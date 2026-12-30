/**
 * Station cutting (spec §6.1) and the small, defensive readers over raw transcript
 * entries that the rest of `server/brief` shares. Every reader tolerates missing or
 * oddly-shaped fields: a transcript is external data.
 */
import type { StationKind } from '../../shared/schema';
import type { RawEntry } from '../claude/transcript';

export type StationCut = {
  uuid: string;
  kind: StationKind;
  at: number;
  prompt: string;
  entries: RawEntry[];
  interrupted: boolean;
  apiError?: string;
};

export type Block = { type: string; [key: string]: unknown };
export type ToolUse = { id: string; name: string; input: unknown };
export type ToolResult = { toolUseId: string; content: unknown; isError: boolean };
export type PendingTool = ToolUse & { at: number };

const INTERRUPT_PREFIX = '[Request interrupted by user';
const CANVAS_PREFIX = '[canvas]';
const COMMAND_TAG = '<command-name>';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** `message.content` as a list of blocks (a string becomes one text block). */
export function blocksOf(entry: RawEntry): Block[] {
  const message = entry.message;
  if (!isObj(message)) return [];
  const content = message.content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  if (!Array.isArray(content)) return [];
  return content.filter((b): b is Block => isObj(b) && typeof b.type === 'string');
}

/** The entry's text: joined text blocks for user/assistant, `content` for system. */
export function textOf(entry: RawEntry): string {
  if (entry.type === 'system') return typeof entry.content === 'string' ? entry.content : '';
  return blocksOf(entry)
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n');
}

/** Epoch ms of the entry, or null when it has no parseable timestamp. */
export function atOf(entry: RawEntry): number | null {
  if (typeof entry.timestamp !== 'string') return null;
  const at = Date.parse(entry.timestamp);
  return Number.isNaN(at) ? null : at;
}

export const messageIdOf = (entry: RawEntry): string | null => {
  const message = entry.message;
  return isObj(message) && typeof message.id === 'string' ? message.id : null;
};

/**
 * Tokens Claude wrote across `entries`. Claude Code writes one entry per content block and repeats
 * the message's usage on each, so a message counts once, at its largest figure.
 */
export function outputTokensOf(entries: readonly RawEntry[]): number {
  const byMessage = new Map<string, number>();
  for (const entry of entries) {
    const id = messageIdOf(entry);
    const usage = isObj(entry.message) ? entry.message.usage : undefined;
    const tokens = isObj(usage) ? usage.output_tokens : undefined;
    if (entry.type !== 'assistant' || id === null || typeof tokens !== 'number') continue;
    byMessage.set(id, Math.max(byMessage.get(id) ?? 0, tokens));
  }
  return [...byMessage.values()].reduce((sum, n) => sum + n, 0);
}

export function toolUsesOf(entry: RawEntry): ToolUse[] {
  if (entry.type !== 'assistant') return [];
  return blocksOf(entry)
    .filter((b) => b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string')
    .map((b) => ({ id: b.id as string, name: b.name as string, input: b.input }));
}

export function toolResultsOf(entry: RawEntry): ToolResult[] {
  if (entry.type !== 'user') return [];
  return blocksOf(entry)
    .filter((b) => b.type === 'tool_result' && typeof b.tool_use_id === 'string')
    .map((b) => ({ toolUseId: b.tool_use_id as string, content: b.content, isError: b.is_error === true }));
}

const isUserText = (entry: RawEntry): boolean =>
  entry.type === 'user' && entry.isMeta !== true && entry.isCompactSummary !== true && toolResultsOf(entry).length === 0;

export const isInterruptMarker = (entry: RawEntry): boolean =>
  entry.type === 'user' && textOf(entry).trimStart().startsWith(INTERRUPT_PREFIX);

export const isCompactBoundary = (entry: RawEntry): boolean =>
  entry.type === 'system' && entry.subtype === 'compact_boundary';

export const isApiError = (entry: RawEntry): boolean =>
  entry.type === 'assistant' && entry.isApiErrorMessage === true;

/** A user entry whose text carries a slash-command echo. */
export function isCommand(entry: RawEntry): boolean {
  return isUserText(entry) && !isInterruptMarker(entry) && textOf(entry).includes(COMMAND_TAG);
}

/** Machine-written user text that is never a prompt (command output and its caveat). */
const MACHINE_TEXT_PREFIXES = ['<local-command-stdout>', '<local-command-stderr>', '<local-command-caveat>'];

/**
 * A typed prompt. Interactive prompts carry `origin: { kind: 'human' }`; SDK prompts
 * (including Atrium's own sessions) carry no origin at all. Any other origin kind
 * (peer messages, task notifications, channels) is injected, not typed.
 */
export function isHumanPrompt(entry: RawEntry): boolean {
  if (!isUserText(entry) || isInterruptMarker(entry) || isCommand(entry)) return false;
  const text = textOf(entry).trimStart();
  if (text.trim() === '' || MACHINE_TEXT_PREFIXES.some((p) => text.startsWith(p))) return false;
  const origin = entry.origin;
  if (origin === undefined || origin === null) return true;
  return isObj(origin) && origin.kind === 'human';
}

/** First index of any of `needles` at or after `from`, with the needle found; linear in `text`. */
function firstOf(text: string, needles: readonly string[], from: number): { at: number; needle: string } | null {
  let best: { at: number; needle: string } | null = null;
  for (const needle of needles) {
    const at = text.indexOf(needle, from);
    if (at >= 0 && (best === null || at < best.at)) best = { at, needle };
  }
  return best;
}

/**
 * Text between the first opening tag and the first closing tag after it, or null. Same result as
 * a lazy `<open>([\s\S]*?)</close>` regex but linear: a regex rescans from every unclosed opening.
 */
export function between(text: string, opens: readonly string[], closes: readonly string[]): string | null {
  const open = firstOf(text, opens, 0);
  if (open === null) return null;
  const start = open.at + open.needle.length;
  const close = firstOf(text, closes, start);
  return close === null ? null : text.slice(start, close.at);
}

const tagValue = (text: string, tag: string): string => (between(text, [`<${tag}>`], [`</${tag}>`]) ?? '').trim();

/** `/name args` from a command echo. */
export function commandPrompt(entry: RawEntry): string {
  const text = textOf(entry);
  const name = tagValue(text, 'command-name').replace(/^\/?/, '/');
  return `${name} ${tagValue(text, 'command-args')}`.trim();
}

/** The station kind an entry starts, or null when it starts none. */
export function stationKindOf(entry: RawEntry): StationKind | null {
  if (entry.isSidechain === true) return null;
  if (isCommand(entry)) return 'command';
  if (!isHumanPrompt(entry)) return null;
  return textOf(entry).trimStart().startsWith(CANVAS_PREFIX) ? 'canvas' : 'prompt';
}

export const promptOf = (entry: RawEntry, kind: StationKind): string =>
  kind === 'command' ? commandPrompt(entry) : textOf(entry);

function apiErrorText(entry: RawEntry): string {
  if (typeof entry.error === 'string' && entry.error !== '') return entry.error;
  return textOf(entry) || 'unknown error';
}

/** Re-derive the flags of a cut from its entries (last assistant entry decides apiError). */
function finish(cut: StationCut): StationCut {
  const lastAssistant = cut.entries.filter((e) => e.type === 'assistant').at(-1);
  const interrupted = cut.entries.some(isInterruptMarker);
  const base = { ...cut, interrupted };
  return lastAssistant !== undefined && isApiError(lastAssistant)
    ? { ...base, apiError: apiErrorText(lastAssistant) }
    : base;
}

/** Cut the active chain into stations (spec §6.1). Entries before the first station are dropped. */
export function cutStations(chain: RawEntry[]): StationCut[] {
  // Local accumulator: each cut's `entries` array is created here and owned by the result.
  const cuts: StationCut[] = [];
  let lastAt = 0;
  for (const entry of chain) {
    if (entry.isSidechain === true || entry.linkOnly === true) continue;
    lastAt = atOf(entry) ?? lastAt;
    const kind = stationKindOf(entry);
    if (kind !== null && entry.uuid !== undefined) {
      cuts.push({ uuid: entry.uuid, kind, at: lastAt, prompt: promptOf(entry, kind), entries: [entry], interrupted: false });
    } else {
      cuts.at(-1)?.entries.push(entry);
    }
  }
  return cuts.map(finish);
}

/**
 * The unanswered tool call the chain currently ends on, if any: a tool_use in the last
 * station with no result, not followed by an interrupt, an API error or a new station.
 */
export function trailingToolCall(chain: RawEntry[]): PendingTool | null {
  const last = cutStations(chain).at(-1);
  if (last === undefined) return null;
  let open: PendingTool[] = [];
  let lastAt = last.at;
  for (const entry of last.entries) {
    lastAt = atOf(entry) ?? lastAt;
    if (isInterruptMarker(entry) || isApiError(entry)) open = [];
    const answered = new Set(toolResultsOf(entry).map((r) => r.toolUseId));
    const at = lastAt;
    open = [...open.filter((t) => !answered.has(t.id)), ...toolUsesOf(entry).map((t) => ({ ...t, at }))];
  }
  return open.at(-1) ?? null;
}

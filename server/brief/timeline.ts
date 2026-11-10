/**
 * The conversation's render units (spec §5.3). Item ids follow the rules shared with
 * the live stream: user → uuid; tool → tool_use id; assistant text → `${message.id}:t${k}`;
 * thinking → `${message.id}:h${k}`; notice → `${uuid}:n`.
 */
import type { TimelineItem } from '../../shared/schema';
import { collapseWhitespace, truncateWords } from '../../shared/text';
import type { RawEntry } from '../claude/transcript';
import { displayText } from './ansi';
import { collapseNoticeRuns, localOutput, suppressedCompactEchoes } from './notices';
import {
  atOf, blocksOf, isApiError, isCompactBoundary, isInterruptMarker, messageIdOf, promptOf, stationKindOf,
  textOf, toolResultsOf, type Block, type ToolResult,
} from './stations';

export const RESULT_CAP = 4000;
const BASH_MAX = 80;
const PATH_MAX = 60;
const CANVAS_TOOL_PREFIX = 'mcp__atrium__';
type ToolItem = Extract<TimelineItem, { type: 'tool' }>;
/** Mutable accumulator, created and consumed inside one `entriesToTimeline` call. */
type State = {
  items: TimelineItem[];
  station: string | null;
  at: number;
  ordinals: Map<string, number>;
  toolIndex: Map<string, number>;
  suppressed: ReadonlySet<string>;
};

const oneLine = (s: string): string => collapseWhitespace(displayText(s));

const field = (input: unknown, key: string): string | null => {
  if (typeof input !== 'object' || input === null) return null;
  const v = (input as Record<string, unknown>)[key];
  return typeof v === 'string' && v.trim() !== '' ? v : null;
};

/** A path shortened to its last segments within `max`, e.g. `…/server/brief/timeline.ts`. */
function pathTail(path: string, max: number): string {
  if (path.length <= max) return path;
  const segments = path.split('/').filter((s) => s !== '');
  let tail = segments.at(-1) ?? path;
  if (tail.length + 2 > max) return `…${tail.slice(tail.length - (max - 1))}`;
  for (let i = segments.length - 2; i >= 0; i -= 1) {
    const next = `${segments[i]}/${tail}`;
    if (next.length + 2 > max) break;
    tail = next;
  }
  return `…/${tail}`;
}

/** One-line description of a tool call for the conversation and standing sentences. */
export function toolSummary(name: string, input: unknown): string {
  const pick = (): string | null => {
    if (name === 'Bash') {
      const cmd = field(input, 'command');
      return cmd === null ? null : truncateWords(oneLine(cmd.trim().split('\n')[0] ?? ''), BASH_MAX);
    }
    if (name === 'Read' || name === 'Edit' || name === 'Write' || name === 'NotebookEdit') {
      const path = field(input, 'file_path') ?? field(input, 'notebook_path');
      return path === null ? null : pathTail(oneLine(path), PATH_MAX);
    }
    if (name === 'Grep' || name === 'Glob') return field(input, 'pattern');
    if (name === 'Agent' || name === 'Task') return field(input, 'description');
    if (name.startsWith(CANVAS_TOOL_PREFIX)) {
      return `canvas: ${field(input, 'title') ?? name.slice(CANVAS_TOOL_PREFIX.length)}`;
    }
    return null;
  };
  const summary = pick();
  return summary === null || oneLine(summary) === '' ? name : oneLine(summary);
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content === undefined || content === null ? '' : JSON.stringify(content);
  return content
    .map((b: unknown) => {
      const block = (typeof b === 'object' && b !== null ? b : {}) as Block;
      if (block.type === 'text' && typeof block.text === 'string') return block.text;
      return block.type === 'image' ? '[image]' : '';
    })
    .filter((t) => t !== '')
    .join('\n');
}

/** Capped, control-stripped result text. */
export function capResult(content: unknown): { result: string; resultTruncated?: true } {
  const text = displayText(resultText(content));
  return text.length > RESULT_CAP ? { result: text.slice(0, RESULT_CAP), resultTruncated: true } : { result: text };
}

function nextOrdinal(state: State, key: string): number {
  const k = state.ordinals.get(key) ?? 0;
  state.ordinals.set(key, k + 1);
  return k;
}

/** Replace each answered tool item (located by `toolIndex`) with a resolved copy. */
function attachResults(state: State, results: ToolResult[]): void {
  for (const r of results) {
    const index = state.toolIndex.get(r.toolUseId);
    const item = index === undefined ? undefined : state.items[index];
    if (index === undefined || item?.type !== 'tool') continue;
    state.items[index] = { ...item, ...capResult(r.content), status: r.isError ? 'error' : 'ok' } satisfies ToolItem;
  }
}

function assistantItems(entry: RawEntry, state: State, station: string): TimelineItem[] {
  const msgId = messageIdOf(entry) ?? entry.uuid ?? 'unknown';
  const parent = typeof entry.parent_tool_use_id === 'string' ? entry.parent_tool_use_id : undefined;
  const at = state.at;
  return blocksOf(entry).flatMap((b): TimelineItem[] => {
    if (b.type === 'text' && typeof b.text === 'string') {
      return [{ type: 'assistant_text', id: `${msgId}:t${nextOrdinal(state, `${msgId}:t`)}`, stationUuid: station, at, text: displayText(b.text) }];
    }
    if (b.type === 'thinking' && typeof b.thinking === 'string') {
      return [{ type: 'thinking', id: `${msgId}:h${nextOrdinal(state, `${msgId}:h`)}`, stationUuid: station, at, text: displayText(b.thinking) }];
    }
    if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
      return [{
        type: 'tool', id: b.id, stationUuid: station, at, name: b.name, summary: toolSummary(b.name, b.input),
        input: b.input, status: 'running', ...(parent !== undefined && { parentToolId: parent }),
      }];
    }
    return [];
  });
}

const notice = (entry: RawEntry, state: State, level: 'info' | 'error', text: string): TimelineItem[] =>
  entry.uuid === undefined ? [] : [{ type: 'notice', id: `${entry.uuid}:n`, stationUuid: state.station, at: state.at, level, text }];

/** Items one entry contributes once a station is open (results are attached separately). */
function itemsOf(entry: RawEntry, state: State, station: string): TimelineItem[] {
  if (isCompactBoundary(entry)) return notice(entry, state, 'info', 'Context compacted');
  if (isInterruptMarker(entry)) return notice(entry, state, 'info', 'Interrupted');
  if (isApiError(entry)) return notice(entry, state, 'error', capResult(textOf(entry) || String(entry.error ?? 'API error')).result);
  if (entry.type === 'assistant') return assistantItems(entry, state, station);
  // Other system subtypes (turn_duration, bridge_status, away_summary, …) produce nothing.
  const output = entry.uuid !== undefined && state.suppressed.has(entry.uuid) ? null : localOutput(entry);
  return output === null ? [] : notice(entry, state, 'info', capResult(output).result);
}

function append(state: State, items: TimelineItem[]): void {
  for (const item of items) {
    if (item.type === 'tool') state.toolIndex.set(item.id, state.items.length);
    state.items.push(item);
  }
}

/** Fold one entry into the (local, single-use) accumulator. */
function step(state: State, entry: RawEntry): void {
  state.at = atOf(entry) ?? state.at;
  const kind = stationKindOf(entry);
  if (kind !== null && entry.uuid !== undefined) {
    const text = displayText(promptOf(entry, kind));
    state.station = entry.uuid;
    append(state, [{ type: 'user', id: entry.uuid, stationUuid: entry.uuid, at: state.at, text, kind }]);
    return;
  }
  if (state.station === null) return;
  attachResults(state, toolResultsOf(entry));
  append(state, itemsOf(entry, state, state.station));
}

/** Tools left running in an earlier station, or in an interrupted one, will never finish. */
function settleStale(items: TimelineItem[]): TimelineItem[] {
  const lastStation = items.filter((i) => i.type === 'user').at(-1)?.stationUuid;
  const interrupted = new Set(items.filter((i) => i.type === 'notice' && i.text === 'Interrupted').map((i) => i.stationUuid));
  return items.map((i) =>
    i.type === 'tool' && i.status === 'running' && (i.stationUuid !== lastStation || interrupted.has(i.stationUuid))
      ? { ...i, status: 'error' as const }
      : i,
  );
}

export function entriesToTimeline(chain: RawEntry[]): TimelineItem[] {
  const main = chain.filter((e) => e.isSidechain !== true && e.linkOnly !== true);
  const state: State = {
    items: [], station: null, at: 0, ordinals: new Map(), toolIndex: new Map(), suppressed: suppressedCompactEchoes(main),
  };
  for (const entry of main) step(state, entry);
  return collapseNoticeRuns(settleStale(state.items));
}

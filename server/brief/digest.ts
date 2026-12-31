/**
 * The Brief (spec §5.3, §6.1, §6.3): stations with activity and outcome, files,
 * tasks, recap, and the seen/delta state — all derived from the active chain.
 */
import type { Activity, Brief, Outcome, Station, Summary } from '../../shared/schema';
import { collapseWhitespace, truncateWords } from '../../shared/text';
import type { RawEntry } from '../claude/transcript';
import type { AgentEdits } from './agent-edits';
import { displayText } from './ansi';
import {
  atOf, cutStations, textOf, toolResultsOf, toolUsesOf, trailingToolCall, type StationCut, type ToolUse,
} from './stations';

export type BriefInput = {
  sessionId: string;
  chain: RawEntry[];
  unreadable: number;
  seenUuid: string | null;
  live: { busy: boolean } | null;
  pending: Brief['pending'];
  summary: Summary | null;
  originAtrium: boolean;
  /** Every entry of the file (not only the chain); lets a rewound-away seen mark be placed. */
  entries?: RawEntry[];
  /** Files edited by subagents, keyed by the Agent call that started each one. */
  agentEdits?: AgentEdits;
  /** When the stored seen mark was made. */
  seenAt?: number | null;
  /**
   * When Atrium began keeping watch. Given for sessions the owner runs in a terminal: a last
   * turn that finished after it, and after any mark on it, has not been looked at here.
   */
  newsSince?: number;
  /** The owner asked for the session to read as unseen. */
  markedUnseen?: boolean;
};

export const LABEL_MAX = 60;
export const GOAL_MAX = 400;
export const EXCERPT_MAX = 600;

const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
const FAMILY: Record<string, keyof Omit<Activity, 'errors'>> = {
  Edit: 'edits', Write: 'edits', NotebookEdit: 'edits', MultiEdit: 'edits',
  Read: 'reads', Bash: 'commands',
  Grep: 'searches', Glob: 'searches', WebSearch: 'searches', WebFetch: 'searches',
  Agent: 'agents', Task: 'agents',
};

/** ANSI sequences and control characters removed, whitespace collapsed. */
export const clean = (s: string): string => collapseWhitespace(displayText(s));

/** A pasted markdown prompt read as one line: heading marks and bold markers say nothing there. */
export const plainProse = (s: string): string => s.replace(/(^|\s)#{1,6}\s+/g, '$1').replace(/\*\*/g, '');

/** Keep the end of `s` within `max`, cutting on a word boundary, prefixed by an ellipsis. */
export function tailWords(s: string, max: number): string {
  if (s.length <= max) return s;
  const tail = s.slice(s.length - (max - 2));
  const space = tail.indexOf(' ');
  const trimmed = space >= 0 && space < tail.length - 1 ? tail.slice(space + 1) : tail;
  return `… ${trimmed}`;
}

/** Joins the head and tail of a long question-ending excerpt. */
export const EXCERPT_JOIN = ' … ';
const EXCERPT_HEAD = 200;

/** `s` cut to at most `max` characters at a word boundary, no ellipsis. */
function headWords(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = s.slice(0, max + 1);
  const space = head.lastIndexOf(' ');
  return (space > 0 ? head.slice(0, space) : head.slice(0, max)).trimEnd();
}

/**
 * Head-truncated excerpt. A long text ending in a question keeps both its beginning
 * (≤ 200 chars) and its end, joined by EXCERPT_JOIN, so the opening sentence and the
 * closing question both survive.
 */
export function excerpt(text: string, max: number): string {
  const c = clean(text);
  if (c.length <= max) return c;
  if (!c.endsWith('?')) return truncateWords(c, max);
  const head = headWords(c, EXCERPT_HEAD);
  const tail = tailWords(c, max - head.length - EXCERPT_JOIN.length + 2).replace(/^… /, '');
  return `${head}${EXCERPT_JOIN}${tail}`;
}

function editedPath(tool: ToolUse): string | null {
  if (!EDIT_TOOLS.has(tool.name) || typeof tool.input !== 'object' || tool.input === null) return null;
  const input = tool.input as Record<string, unknown>;
  const path = input.file_path ?? input.notebook_path;
  return typeof path === 'string' && path !== '' ? path : null;
}

type CutFacts = { activity: Activity; toolCalls: number; edits: string[]; lastText: string; endedAt?: number };

function factsOf(cut: StationCut, agentEdits?: AgentEdits): CutFacts {
  const tools = cut.entries.flatMap(toolUsesOf);
  const errors = cut.entries.flatMap(toolResultsOf).filter((r) => r.isError).length;
  const zero: Activity = { edits: 0, reads: 0, commands: 0, searches: 0, agents: 0, errors };
  const activity = tools.reduce<Activity>((acc, t) => {
    const family = FAMILY[t.name];
    return family === undefined ? acc : { ...acc, [family]: acc[family] + 1 };
  }, zero);
  const texts = cut.entries.filter((e) => e.type === 'assistant').map(textOf).filter((t) => t.trim() !== '');
  const times = cut.entries.map(atOf).filter((t): t is number => t !== null);
  // A subagent's edits belong to the station whose Agent call started it.
  const edits = tools.flatMap((t) => {
    const own = editedPath(t);
    return own !== null ? [own] : [...(agentEdits?.get(t.id) ?? [])];
  });
  return { activity, toolCalls: tools.length, edits, lastText: texts.at(-1) ?? '', endedAt: times.at(-1) };
}

type OutcomeCtx = {
  isLast: boolean; live: BriefInput['live']; pending: Brief['pending']; asking: boolean;
  /** Not live anywhere, and the chain ends on a tool call that never got its result. */
  cutOff: boolean;
};

/** Spec §6.1 outcome, first match. */
function outcomeOf(cut: StationCut, ctx: OutcomeCtx): Outcome {
  if (cut.interrupted) return 'interrupted';
  if (cut.apiError !== undefined) return 'error';
  if (ctx.isLast && (ctx.pending !== null || ctx.asking)) return 'waiting';
  if (ctx.isLast && ctx.live?.busy === true) return 'running';
  if (ctx.isLast && ctx.cutOff) return 'interrupted';
  return 'done';
}

function toStation(cut: StationCut, index: number, ctx: OutcomeCtx, summary: Summary | null, agentEdits?: AgentEdits): Station {
  const facts = factsOf(cut, agentEdits);
  const outcome = outcomeOf(cut, ctx);
  const label = summary?.stationLabels[cut.uuid] ?? truncateWords(clean(cut.prompt), LABEL_MAX);
  return {
    uuid: cut.uuid, index, outcome, seen: false, kind: cut.kind, at: cut.at,
    ...(outcome !== 'running' && facts.endedAt !== undefined && { endedAt: facts.endedAt }),
    prompt: displayText(cut.prompt), label, activity: facts.activity, toolCalls: facts.toolCalls,
    files: [...new Set(facts.edits)], replyExcerpt: excerpt(facts.lastText, EXCERPT_MAX),
  };
}

function firstQuestion(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const questions = (input as { questions?: unknown }).questions;
  const first: unknown = Array.isArray(questions) ? questions[0] : undefined;
  const text = typeof first === 'object' && first !== null ? (first as { question?: unknown }).question : undefined;
  return typeof text === 'string' && text.trim() !== '' ? clean(text) : null;
}

/** A question the chain ends on (unanswered AskUserQuestion), as a Brief pending. */
function chainQuestion(chain: RawEntry[]): Brief['pending'] {
  const tool = trailingToolCall(chain);
  if (tool?.name !== 'AskUserQuestion') return null;
  return { kind: 'question', text: firstQuestion(tool.input) ?? 'a question' };
}

function fileTable(stations: Station[], cuts: StationCut[], agentEdits?: AgentEdits): Brief['files'] {
  const table = new Map<string, { path: string; edits: number; lastStation: number }>();
  cuts.forEach((cut, i) => {
    for (const path of factsOf(cut, agentEdits).edits) {
      const prev = table.get(path);
      table.set(path, { path, edits: (prev?.edits ?? 0) + 1, lastStation: stations[i]?.index ?? i });
    }
  });
  return [...table.values()];
}

const STATUSES = new Set(['pending', 'in_progress', 'completed']);

function tasksOf(chain: RawEntry[]): Brief['tasks'] {
  const call = chain.flatMap(toolUsesOf).filter((t) => t.name === 'TodoWrite').at(-1);
  const todos = (call?.input as { todos?: unknown } | undefined)?.todos;
  if (!Array.isArray(todos)) return [];
  return todos.flatMap((t: unknown) => {
    const { content, status } = (typeof t === 'object' && t !== null ? t : {}) as Record<string, unknown>;
    if (typeof content !== 'string' || typeof status !== 'string' || !STATUSES.has(status)) return [];
    return [{ text: clean(content), status: status as Brief['tasks'][number]['status'] }];
  });
}

/** Claude Code ends some recaps with a settings hint; it is not part of the recap. */
const RECAP_HINT_RE = /\s*\(disable recaps in \/config\)\s*$/;

function recapOf(chain: RawEntry[]): Brief['recap'] {
  const entry = chain.filter((e) => e.type === 'system' && e.subtype === 'away_summary').at(-1);
  if (entry === undefined) return null;
  const text = clean(textOf(entry)).replace(RECAP_HINT_RE, '');
  return text === '' ? null : { text, at: atOf(entry) ?? 0 };
}

/**
 * Index of the last station the stored mark covers, or -1. A mark that is not on the
 * chain (rewound away) resolves to the station holding its nearest on-chain ancestor
 * when `entries` are given; otherwise nothing counts as seen.
 */
function markIndex(seenUuid: string | null, cuts: StationCut[], entries: RawEntry[] | undefined): number {
  if (seenUuid === null) return -1;
  const holder = new Map<string, number>();
  cuts.forEach((cut, i) => cut.entries.forEach((e) => e.uuid !== undefined && holder.set(e.uuid, i)));
  const direct = holder.get(seenUuid);
  if (direct !== undefined) return direct;
  const byUuid = new Map((entries ?? []).filter((e) => e.uuid !== undefined).map((e) => [e.uuid as string, e]));
  const visited = new Set<string>();
  let cursor = byUuid.get(seenUuid);
  while (cursor?.uuid !== undefined && !visited.has(cursor.uuid)) {
    visited.add(cursor.uuid);
    const at = holder.get(cursor.uuid);
    if (at !== undefined && cursor.uuid !== seenUuid) return at;
    const parent = cursor.parentUuid ?? cursor.logicalParentUuid;
    cursor = parent ? byUuid.get(parent) : undefined;
  }
  return -1;
}

/**
 * When the turn's own work last moved: its newest reply or tool result. A recap, a notice or a
 * compaction written into the turn later is not work.
 */
export function workedAt(cut: StationCut): number | null {
  const times = cut.entries
    .filter((e) => e.type === 'assistant' || toolResultsOf(e).length > 0)
    .map(atOf)
    .filter((t): t is number => t !== null);
  return times.length === 0 ? null : Math.max(...times);
}

/** Outcomes that are an end the owner may have missed. An interrupt is theirs; a running turn is not over. */
const ENDED: ReadonlySet<Outcome> = new Set<Outcome>(['done', 'error']);

/**
 * Did the last turn finish after the owner last looked? Typing a prompt proves they saw what came
 * before it, not the reply to it: that reply is news until a mark on the turn is made after its
 * work ended. For a terminal session nothing before Atrium kept watch counts as news.
 */
function endedUnlooked(input: BriefInput, last: StationCut, markOnLast: boolean): boolean {
  const worked = workedAt(last);
  if (worked === null) return false;
  const looked = markOnLast ? (input.seenAt ?? null) : null;
  if (input.originAtrium) return looked !== null && worked > looked;
  if (input.markedUnseen === true) return true;
  if (input.newsSince === undefined) return false;
  return worked > Math.max(input.newsSince, looked ?? 0);
}

type SeenThrough = { mark: number; implicit: number };

/** The stored mark's station, and for non-Atrium sessions the later of it and the last typed station. */
function seenThrough(input: BriefInput, cuts: StationCut[]): SeenThrough {
  const mark = markIndex(input.seenUuid, cuts, input.entries);
  if (input.originAtrium) return { mark, implicit: mark };
  const lastTyped = cuts.reduce((acc, c, i) => (c.kind === 'canvas' ? acc : i), -1);
  return { mark, implicit: Math.max(mark, lastTyped) };
}

/** Effective seen index (spec §6.1, amended): the last station steps back out when it ended unlooked. */
function seenIndex(input: BriefInput, cuts: StationCut[], lastOutcome: Outcome | undefined): number {
  const { mark, implicit } = seenThrough(input, cuts);
  const lastIdx = cuts.length - 1;
  const last = cuts[lastIdx];
  if (last === undefined || implicit < lastIdx || lastOutcome === undefined || !ENDED.has(lastOutcome)) return implicit;
  return endedUnlooked(input, last, mark === lastIdx) ? lastIdx - 1 : implicit;
}

function deltaOf(stations: Station[], from: number): Brief['delta'] {
  const unseen = stations.filter((s) => !s.seen);
  if (unseen.length === 0) return null;
  const errors = unseen.reduce((n, s) => n + s.activity.errors + (s.outcome === 'error' ? 1 : 0), 0);
  return { fromStation: from, stations: unseen.length, files: [...new Set(unseen.flatMap((s) => s.files))], errors };
}

export function buildBrief(input: BriefInput): Brief {
  const cuts = cutStations(input.chain);
  const derived = input.pending ?? chainQuestion(input.chain);
  const asking = input.pending === null && derived !== null;
  // Nothing is running it, yet its last tool call has no result: the turn was cut off mid-request.
  const cutOff = input.live === null && trailingToolCall(input.chain) !== null;
  const ctx = (i: number): OutcomeCtx => ({
    isLast: i === cuts.length - 1, live: input.live, pending: input.pending, asking, cutOff,
  });
  const unmarked = cuts.map((cut, i) => toStation(cut, i, ctx(i), input.summary, input.agentEdits));
  const seen = seenIndex(input, cuts, unmarked.at(-1)?.outcome);
  const stations = unmarked.map((station, i) => ({ ...station, seen: i <= seen }));
  const goalCut = cuts.find((c) => c.kind !== 'command') ?? cuts[0];
  return {
    sessionId: input.sessionId,
    goal: goalCut === undefined ? '' : truncateWords(plainProse(clean(goalCut.prompt)), GOAL_MAX),
    stations,
    files: fileTable(stations, cuts, input.agentEdits),
    tasks: tasksOf(input.chain),
    pending: derived,
    delta: deltaOf(stations, seen + 1),
    recap: recapOf(input.chain),
    summary: input.summary,
    unreadableLines: input.unreadable,
  };
}

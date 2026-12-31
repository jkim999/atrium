import { basename } from 'node:path';
import { MAX_TAIL, type Brief, type EntryBuild, type Place, type SessionEntry, type Station, type Summary } from '../../shared/schema';
import { collapseWhitespace, truncateWords } from '../../shared/text';
import type { AgentEdits } from '../brief/agent-edits';
import { buildBrief, workedAt } from '../brief/digest';
import { deriveAttention, type ReviewNeed } from '../brief/attention';
import { toolSummary } from '../brief/timeline';
import { cutStations, outputTokensOf, trailingToolCall } from '../brief/stations';
import { activeChain, metaOf, type TranscriptMeta } from '../claude/chain';
import type { RawEntry } from '../claude/transcript';
import { workDirOf } from '../claude/workdir';
import type { Placement } from '../store/state';
import { standingFailure, type HubFailure } from '../run/hub-failure';

export const TITLE_MAX = 60;

export type LiveInfo = {
  live: SessionEntry['live'];
  busy: boolean;
  externalPid?: number;
  alsoOpenPid?: number;
};

export type EntryInput = {
  id: string;
  slug: string;
  mtimeMs: number;
  birthtimeMs: number;
  entries: RawEntry[];
  unreadable: number;
  seenUuid: string | null;
  /** When the seen mark was made. */
  seenAt?: number | null;
  /** When Atrium began keeping watch (spec §6.3); a terminal turn that ended after it can be news. */
  watchingSince?: number;
  /** The owner marked the session unseen. */
  markedUnseen?: boolean;
  /** When sessions began to stay on the list until the owner moves them to Quiet. */
  keepingSince?: number;
  /** It has been on the list since then. */
  kept?: boolean;
  /** Where the owner put it, if they did. */
  placement?: Placement | null;
  originAtrium: boolean;
  live: LiveInfo;
  pending: Brief['pending'];
  /** The driver error the hub reported for this session, if any (spec §10). */
  failed?: HubFailure | null;
  summary: Summary | null;
  pinned: boolean;
  archived: boolean;
  now: number;
  /** Files edited by subagents (only loaded for a session whose brief is being kept). */
  agentEdits?: AgentEdits;
  /** The session's build, as its entry carries it. */
  build?: EntryBuild;
  /** Set only for the member a finished review's open findings go to. */
  review?: ReviewNeed | null;
};

/** The unanswered trailing tool call of a chain, as the attention hint needs it. */
export type ToolHint = { name: string; summary: string; at: number };

export type Built = { entry: SessionEntry; brief: Brief; chain: RawEntry[]; tool: ToolHint | null };

/** Project directory slug back to a path-like name (lossy: `-` and `/` look alike). */
export function decodeSlug(slug: string): string {
  return slug.replace(/-/g, '/');
}

/**
 * The directory the session worked in (not the one its shell stood in last, which moves and can
 * end anywhere), else the last one recorded, else the project directory's own name.
 */
function projectOf(entries: readonly RawEntry[], meta: TranscriptMeta, slug: string): { cwd: string; project: string } {
  const cwd = workDirOf(entries) ?? meta.cwd ?? decodeSlug(slug);
  return { cwd, project: basename(cwd) || cwd };
}

function originOf(input: EntryInput, meta: TranscriptMeta): SessionEntry['origin'] {
  if (input.originAtrium) return 'atrium';
  return meta.entrypoint?.startsWith('sdk-') ? 'programmatic' : 'terminal';
}

function modelOf(chain: RawEntry[]): string | undefined {
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const entry = chain[i];
    if (entry?.type !== 'assistant') continue;
    const model = (entry.message as { model?: unknown } | undefined)?.model;
    if (typeof model === 'string' && model !== '' && model !== '<synthetic>') return model;
  }
  return undefined;
}

/** The effort level Claude Code wrote on the newest reply that carries one. */
function effortOf(chain: RawEntry[]): string | undefined {
  const effort = chain.findLast((e) => e.type === 'assistant' && typeof e.effort === 'string' && e.effort !== '')?.effort;
  return typeof effort === 'string' ? effort : undefined;
}

/** The turn in progress: when it began and what Claude has done and written in it so far. */
function runningOf(last: Station, chain: RawEntry[], tool: ToolHint | null): NonNullable<SessionEntry['running']> {
  const outputTokens = outputTokensOf(cutStations(chain).at(-1)?.entries ?? []);
  return { startedAt: last.at, toolCalls: last.toolCalls, ...(outputTokens > 0 && { outputTokens }), ...(tool !== null && { tool: tool.name }) };
}

function toolHintOf(chain: RawEntry[]): ToolHint | null {
  const call = trailingToolCall(chain);
  return call === null ? null : { name: call.name, summary: toolSummary(call.name, call.input), at: call.at };
}

/**
 * A custom title, else Claude's own, else the saved summary's headline, else the goal.
 * Sessions started in Atrium often have neither title, and several can share a first prompt.
 */
function titleOf(meta: TranscriptMeta, goal: string, summary: Summary | null): string {
  const headline = collapseWhitespace(summary?.headline ?? '');
  const derived = headline !== '' ? headline : goal;
  return meta.customTitle ?? meta.aiTitle ?? (derived === '' ? 'Untitled session' : truncateWords(derived, TITLE_MAX));
}

/**
 * On the owner's list: it goes to Quiet only when they put it there. Reading it, closing its
 * terminal and leaving it alone do not. Batch runs were never on the list.
 */
function isKept(input: EntryInput, origin: SessionEntry['origin'], last: Station | undefined): boolean {
  if (origin === 'programmatic' || last === undefined) return false;
  if (input.kept === true || input.markedUnseen === true || input.live.live !== 'none') return true;
  return input.keepingSince !== undefined && (last.endedAt ?? last.at) > input.keepingSince;
}

/** What still holds of where the owner put the session: nothing once they have spoken to it again. */
function placementNow(input: EntryInput, chain: RawEntry[], last: Station | undefined): { place?: Place; sortAt?: number } {
  const { placement } = input;
  if (placement == null || placement.stationUuid !== last?.uuid) return {};
  const cut = cutStations(chain).at(-1);
  const worked = cut === undefined ? null : workedAt(cut);
  const holds = placement.group !== undefined && (worked === null || worked <= placement.group.at);
  return {
    ...(holds && { place: placement.group?.place }),
    ...(placement.sortAt !== undefined && { sortAt: placement.sortAt }),
  };
}

/** Derive the brief and index entry for one session; null when it has no stations or no work in it. */
export function buildSession(input: EntryInput): Built | null {
  const chain = activeChain(input.entries);
  const meta = metaOf(input.entries);
  const { live } = input;
  const origin = originOf(input, meta);
  const brief = buildBrief({
    sessionId: input.id,
    chain,
    entries: input.entries,
    unreadable: input.unreadable,
    seenUuid: input.seenUuid,
    ...(input.seenAt != null && { seenAt: input.seenAt }),
    // Nobody returns to a batch run: only a session the owner types into can have missed news.
    ...(origin === 'terminal' && input.watchingSince !== undefined && { newsSince: input.watchingSince }),
    ...(origin === 'terminal' && input.markedUnseen === true && { markedUnseen: true }),
    live: live.live === 'none' ? null : { busy: live.busy },
    pending: input.pending,
    summary: input.summary,
    originAtrium: input.originAtrium,
    ...(input.agentEdits !== undefined && { agentEdits: input.agentEdits }),
  });
  if (brief.stations.length === 0) return null;
  // Only local slash commands and Claude never spoke (a terminal opened, `/model`, closed): nothing to return to.
  if (brief.stations.every((s) => s.kind === 'command') && !chain.some((e) => e.type === 'assistant')) return null;
  const tool = toolHintOf(chain);
  const last = brief.stations.at(-1);
  const placed = placementNow(input, chain, last);
  const verdict = deriveAttention({
    brief,
    live: live.live,
    busy: live.busy,
    now: input.now,
    kept: isKept(input, origin, last),
    ...(placed.place !== undefined && { place: placed.place }),
    failed: standingFailure(input.failed ?? null, last),
    ...(input.review != null && { review: input.review }),
    ...(tool !== null && { lastToolPendingSince: tool.at, lastToolName: tool.name, lastToolSummary: tool.summary }),
  });
  const { cwd, project } = projectOf(input.entries, meta, input.slug);
  const model = modelOf(chain);
  const effort = effortOf(chain);
  const entry: SessionEntry = {
    id: input.id,
    title: titleOf(meta, brief.goal, input.summary),
    cwd,
    project,
    ...(meta.branch !== undefined && meta.branch !== 'HEAD' && { branch: meta.branch }),
    ...(model !== undefined && { model }),
    ...(effort !== undefined && { effort }),
    createdAt: meta.firstAt ?? input.birthtimeMs,
    updatedAt: meta.lastAt ?? input.mtimeMs,
    sortAt: placed.sortAt ?? last?.at ?? input.birthtimeMs,
    origin,
    live: live.live,
    ...(live.externalPid !== undefined && { externalPid: live.externalPid }),
    ...(live.alsoOpenPid !== undefined && { alsoOpenPid: live.alsoOpenPid }),
    attention: verdict.attention,
    standing: verdict.standing,
    standingSource: verdict.standingSource,
    ...(verdict.standingAt !== undefined && { standingAt: verdict.standingAt }),
    stationCount: brief.stations.length,
    unseenStations: brief.stations.filter((s) => !s.seen).length,
    tail: brief.stations.slice(-MAX_TAIL).map(({ uuid, index, outcome, seen, kind }) => ({ uuid, index, outcome, seen, kind })),
    ...(last?.outcome === 'running' && { running: runningOf(last, chain, tool) }),
    pinned: input.pinned,
    archived: input.archived,
    ...(input.build !== undefined && { build: input.build }),
  };
  return { entry, brief, chain, tool };
}

/**
 * What the command palette lists for a query: sessions (by title, project or a
 * turn label already in memory), then actions. Pure; `Palette.tsx` renders it.
 */
import type { SessionEntry } from '@shared/schema';
import type { Look, ThemePref } from '../state/prefs';
import type { KnownStations } from '../state/station-index';
import { TIER, type TextMatch, matchText } from './palette-match';

export type SessionHit = {
  kind: 'session';
  key: string;
  entry: SessionEntry;
  /** Set when the session was found by one of its turns. */
  station?: { uuid: string; label: string };
};

export type ActionId = 'new-session' | 'theme-light' | 'theme-dark' | 'theme-system' | 'look-graphite' | 'look-transit' | 'batch-runs' | 'network' | 'notify' | 'shortcuts' | 'session' | 'auto-summary' | 'builds' | 'pond' | 'quiet-ready';
/** `id: 'session'` is an action of the open session; its `key` names it in the session-actions store. */
export type ActionHit = { kind: 'action'; key: string; id: ActionId; label: string; current?: boolean };
export type Hit = SessionHit | ActionHit;

/** With nothing typed: every session that needs the owner, then recents up to this many rows. */
export const EMPTY_QUERY_ROWS = 7;
export const MAX_SESSION_ROWS = 12;
/** A turn-label search asks the server about at most this many sessions, and only from this query length. */
export const PEEK_LIMIT = 8;
export const PEEK_MIN_QUERY = 3;

const FIELD = { title: 2, project: 1, station: 0 } as const;
type Ranked = { hit: SessionHit; match: TextMatch; field: number; order: number };

function best(a: Ranked | null, b: Ranked | null): Ranked | null {
  if (!a || !b) return a ?? b;
  return compare(a, b) <= 0 ? a : b;
}

/** Tier, then where it matched (title, project, turn), then contiguity, then the order given (attention, recency). */
function compare(a: Ranked, b: Ranked): number {
  return b.match.tier - a.match.tier
    || b.field - a.field
    || (a.match.tier === TIER.subsequence ? b.match.score - a.match.score : 0)
    || a.order - b.order;
}

function rankEntry(query: string, entry: SessionEntry, order: number, known?: KnownStations): Ranked | null {
  const plain: SessionHit = { kind: 'session', key: entry.id, entry };
  const on = (text: string, field: number, hit: SessionHit): Ranked | null => {
    const match = matchText(query, text);
    return match ? { hit, match, field, order } : null;
  };
  let found = best(on(entry.title, FIELD.title, plain), on(entry.project, FIELD.project, plain));
  for (const station of known?.labels ?? []) {
    found = best(found, on(station.label, FIELD.station, { ...plain, station }));
  }
  return found;
}

/** `ordered` is the index in attention order, most recent first within a group. */
export function sessionHits(
  query: string,
  ordered: readonly SessionEntry[],
  known: Record<string, KnownStations>,
): SessionHit[] {
  if (query.trim() === '') {
    const needsYou = ordered.filter((entry) => entry.attention === 'needs_you');
    const recents = ordered
      .filter((entry) => entry.attention !== 'needs_you')
      .sort((a, b) => b.sortAt - a.sortAt)
      .slice(0, Math.max(0, EMPTY_QUERY_ROWS - needsYou.length));
    return [...needsYou, ...recents].map((entry) => ({ kind: 'session', key: entry.id, entry }));
  }
  return ordered
    .map((entry, order) => rankEntry(query, entry, order, known[entry.id]))
    .filter((ranked): ranked is Ranked => ranked !== null)
    .sort(compare)
    .slice(0, MAX_SESSION_ROWS)
    .map((ranked) => ranked.hit);
}

/**
 * Which sessions to peek at for turn labels: none while the query is short or
 * some title already matches; otherwise project matches first, then the top of
 * the index, `PEEK_LIMIT` in all.
 */
export function sessionsToPeek(query: string, ordered: readonly SessionEntry[]): SessionEntry[] {
  if (query.trim().length < PEEK_MIN_QUERY) return [];
  if (ordered.some((entry) => matchText(query, entry.title))) return [];
  const byProject = ordered.filter((entry) => matchText(query, entry.project));
  const rest = ordered.filter((entry) => !byProject.includes(entry));
  return [...byProject, ...rest].slice(0, PEEK_LIMIT);
}

export type ActionContext = { theme: ThemePref; look?: Look; batchRuns: boolean; /** Desktop notifications; the action is left out where the browser has none or blocks them. */ notify?: 'on' | 'off' | 'blocked' | 'unsupported'; /** Already on the Network: going there is not offered. */ onNetwork?: boolean; /** What the open session offers, listed first. */ session?: readonly { key: string; label: string }[]; /** Whether summaries are written unasked; left out until the server has said. */ autoSummary?: boolean | null; /** Whether builds and reviews are shown; left out until the server has said. */ builds?: boolean | null; /** How many sessions are ready for the owner; the action is offered while there are any. */ ready?: number };

function allActions({ theme, look, batchRuns, onNetwork, notify, session = [], autoSummary, builds, ready = 0 }: ActionContext): ActionHit[] {
  const looked = (id: Look, label: string): ActionHit => ({
    kind: 'action', key: `look-${id}`, id: `look-${id}`, label: `Look: ${label}`, current: look === id,
  });
  const themed = (pref: ThemePref): ActionHit => ({
    kind: 'action', key: `theme-${pref}`, id: `theme-${pref}`, label: `Theme: ${pref}`, current: theme === pref,
  });
  return [
    ...session.map(({ key, label }): ActionHit => ({ kind: 'action', key: `session:${key}`, id: 'session', label })),
    { kind: 'action', key: 'new-session', id: 'new-session', label: 'New session' },
    ...(ready > 0
      ? [{ kind: 'action', key: 'quiet-ready', id: 'quiet-ready', label: ready === 1 ? 'Move the ready session to Quiet' : `Move all ${ready} ready sessions to Quiet` } as const]
      : []),
    themed('light'),
    themed('dark'),
    themed('system'),
    looked('graphite', 'Graphite'),
    looked('transit', 'Transit'),
    { kind: 'action', key: 'batch-runs', id: 'batch-runs', label: batchRuns ? 'Hide batch runs' : 'Show batch runs' },
    ...(notify === 'on' || notify === 'off'
      ? [{ kind: 'action', key: 'notify', id: 'notify', label: notify === 'on' ? 'Turn notifications off' : 'Turn notifications on' } as const]
      : []),
    ...(typeof autoSummary === 'boolean'
      ? [{ kind: 'action', key: 'auto-summary', id: 'auto-summary', label: autoSummary ? 'Turn automatic summaries off' : 'Turn automatic summaries on' } as const]
      : []),
    ...(typeof builds === 'boolean'
      ? [{ kind: 'action', key: 'builds', id: 'builds', label: builds ? 'Turn builds and reviews off' : 'Turn builds and reviews on' } as const]
      : []),
    ...(onNetwork ? [] : [{ kind: 'action', key: 'network', id: 'network', label: 'Go to Network' } as const]),
    { kind: 'action', key: 'pond', id: 'pond', label: 'Go to the pond' },
    { kind: 'action', key: 'shortcuts', id: 'shortcuts', label: 'Keyboard shortcuts' },
  ];
}

export function actionHits(query: string, context: ActionContext): ActionHit[] {
  const actions = allActions(context);
  if (query.trim() === '') return actions;
  return actions
    .map((hit, order) => ({ hit, match: matchText(query, hit.label), order }))
    .filter((ranked): ranked is { hit: ActionHit; match: TextMatch; order: number } => ranked.match !== null)
    .sort((a, b) => b.match.tier - a.match.tier || a.order - b.order)
    .map((ranked) => ranked.hit);
}

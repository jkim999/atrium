/**
 * The session index: every SessionEntry the client knows, plus the filters the
 * Network applies. Fed by `load()` (REST) and `apply()` (pushed events).
 * Also owns `document.title`, which carries the needs-you count.
 */
import { type Attention, type ServerEvent, type SessionEntry, SessionEntrySchema } from '@shared/schema';
import { useMemo } from 'react';
import { create } from 'zustand';
import { ApiError, api } from '../api/client';
import type { SocketStatus } from '../api/socket';

/** Group order on the Network; also the order of `Attention` itself. */
export const ATTENTION_ORDER: readonly Attention[] = ['needs_you', 'failed', 'working', 'ready', 'quiet'];

export type SessionFilters = { project: string | null; programmatic: boolean; archived: boolean };
export type SessionGroup = { attention: Attention; entries: SessionEntry[] };

export type SessionsState = {
  entries: Record<string, SessionEntry>;
  /** True once one `load()` has succeeded; drives skeletons. */
  loaded: boolean;
  /** The last `load()` failure, cleared by the next success. Entries are kept. */
  loadError: ApiError | null;
  connection: SocketStatus;
  filters: SessionFilters;
  load(): Promise<void>;
  apply(event: ServerEvent): void;
  grouped(): SessionGroup[];
  /** Merge a filter change; refetches when it widens what the server must send. */
  setFilters(patch: Partial<SessionFilters>): Promise<void>;
  setConnection(status: SocketStatus): void;
};

const DEFAULT_FILTERS: SessionFilters = { project: null, programmatic: false, archived: false };
const BASE_TITLE = 'Atrium';

function isVisible(entry: SessionEntry, filters: SessionFilters): boolean {
  if (entry.archived && !filters.archived) return false;
  if (entry.origin === 'programmatic' && !filters.programmatic) return false;
  return filters.project === null || entry.project === filters.project;
}

function byPinnedThenRecent(a: SessionEntry, b: SessionEntry): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
}

/** Pure grouping: attention order, empty groups dropped, pinned then most recent within a group. */
export function groupEntries(entries: Record<string, SessionEntry>, filters: SessionFilters): SessionGroup[] {
  const visible = Object.values(entries).filter((entry) => isVisible(entry, filters));
  return ATTENTION_ORDER.map((attention) => ({
    attention,
    entries: visible.filter((entry) => entry.attention === attention).sort(byPinnedThenRecent),
  })).filter((group) => group.entries.length > 0);
}

/** Sessions waiting on the owner. Ignores the project filter: a hidden project can still need you. */
export function needsYouCount(entries: Record<string, SessionEntry>, filters: SessionFilters): number {
  return Object.values(entries).filter(
    (entry) => entry.attention === 'needs_you' && isVisible(entry, { ...filters, project: null }),
  ).length;
}

export function titleFor(count: number): string {
  return count > 0 ? `(${count}) ${BASE_TITLE}` : BASE_TITLE;
}

/** Distinct project names among the known sessions, for the filter control. */
export function projectsOf(entries: Record<string, SessionEntry>): string[] {
  return [...new Set(Object.values(entries).map((entry) => entry.project))].sort((a, b) => a.localeCompare(b));
}

function indexPath(filters: SessionFilters): string {
  const include = [filters.programmatic ? 'programmatic' : null, filters.archived ? 'archived' : null].filter(Boolean);
  return include.length > 0 ? `/sessions?include=${include.join(',')}` : '/sessions';
}

function upsert(
  entries: Record<string, SessionEntry>,
  changed: readonly SessionEntry[],
  removed: readonly string[],
): Record<string, SessionEntry> {
  const gone = new Set(removed);
  const kept = Object.entries(entries).filter(([id]) => !gone.has(id));
  return Object.fromEntries([...kept, ...changed.filter((e) => !gone.has(e.id)).map((e) => [e.id, e] as const)]);
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  console.error('[sessions] unexpected load failure', error);
  return new ApiError({ code: 'error', message: 'Could not load sessions.', status: 0 });
}

export const useSessions = create<SessionsState>()((set, get) => ({
  entries: {},
  loaded: false,
  loadError: null,
  connection: 'connecting',
  filters: DEFAULT_FILTERS,

  async load() {
    try {
      const data = await api.get<unknown>(indexPath(get().filters));
      const parsed = SessionEntrySchema.array().safeParse(data);
      if (!parsed.success) {
        throw new ApiError({ code: 'bad_response', message: 'The session list could not be read.', status: 200 });
      }
      set({ entries: upsert({}, parsed.data, []), loaded: true, loadError: null });
    } catch (error) {
      set({ loadError: toApiError(error) });
    }
  },

  apply(event) {
    if (event.type !== 'sessions.changed') return;
    set({ entries: upsert(get().entries, event.entries, event.removed) });
  },

  grouped() {
    return groupEntries(get().entries, get().filters);
  },

  async setFilters(patch) {
    const before = get().filters;
    const filters = { ...before, ...patch };
    set({ filters });
    const widened = (filters.programmatic && !before.programmatic) || (filters.archived && !before.archived);
    if (widened) await get().load();
  },

  setConnection(connection) {
    set({ connection });
  },
}));

/**
 * The grouped index for rendering. Use this in components: `grouped()` builds
 * new arrays on every call, so it must not be used as a zustand selector.
 */
export function useGroupedSessions(): SessionGroup[] {
  const entries = useSessions((state) => state.entries);
  const filters = useSessions((state) => state.filters);
  return useMemo(() => groupEntries(entries, filters), [entries, filters]);
}

function syncTitle(state: SessionsState): void {
  const title = titleFor(needsYouCount(state.entries, state.filters));
  if (document.title !== title) document.title = title;
}

useSessions.subscribe(syncTitle);

/** Back to the initial state, for tests. */
export function resetSessionsForTests(): void {
  useSessions.setState({
    entries: {}, loaded: false, loadError: null, connection: 'connecting', filters: DEFAULT_FILTERS,
  });
}

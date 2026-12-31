/**
 * The session the owner has open: its detail, the timeline pages held, pending
 * permission requests, and the "since you left" snapshot for this visit.
 * One store; `open(id)` replaces whatever was open before.
 */
import {
  type Brief, type PatchSessionBody, type PermissionDecision, type PermissionRequest, type ServerEvent,
  type SessionDetail, SessionDetailSchema, type SessionEntry, type TimelineItem, TimelineItemSchema, type TurnActivity,
} from '@shared/schema';
import { create } from 'zustand';
import { ApiError, api, errorMessage } from '../api/client';
import {
  type Resolution, appendDelta, mergeRefetched, prependItems, settleDropped, snapshotDelta, upsertItems, upsertRequest,
} from '../session/model';
import { applyCanvasEvent, canvasFor } from './canvas';
import { liveSocket, onLiveReconnect, onServerEvent } from './live';
import { type MissedVisual, missedVisuals } from './missed-visuals';

export const TIMELINE_PAGE = 100;
export const SEEN_DELAY_MS = 3000;

export type OpenStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'error';
export type SummaryState = 'idle' | 'pending' | 'failed';

type Data = {
  id: string | null;
  status: OpenStatus;
  loadError: string | null;
  detail: SessionDetail | null;
  items: TimelineItem[];
  hasMore: boolean;
  loadingOlder: boolean;
  /** The finished unseen turns as they stood when the session was opened; kept until `close()` (spec §6.3). */
  deltaSnapshot: Brief['delta'];
  /** The visuals Claude drew or redrew that this browser had not shown when the session was opened; kept until `close()`. */
  missedVisuals: MissedVisual[];
  /** What the owner answered to each question request this visit, by request id. */
  answers: Record<string, Record<string, string>>;
  /** Every request seen this visit, resolved or not, in arrival order. */
  permissions: PermissionRequest[];
  resolutions: Record<string, Resolution>;
  summaryState: SummaryState;
  /** What the turn Atrium is running is doing, as it streams; null between turns and for sessions run elsewhere. */
  activity: TurnActivity | null;
};

type Actions = {
  open(id: string): Promise<void>;
  close(): void;
  loadOlder(): Promise<void>;
  apply(event: ServerEvent): void;
  /** Rejects with the `ApiError` when the message was not accepted. */
  send(text: string): Promise<void>;
  interrupt(): Promise<void>;
  decide(requestId: string, decision: PermissionDecision): Promise<void>;
  markSeen(): Promise<void>;
  markUnseen(): Promise<void>;
  requestSummary(): Promise<void>;
  rename(title: string): Promise<void>;
  setFlags(flags: Pick<PatchSessionBody, 'pinned' | 'archived'>): Promise<void>;
  continueHere(): Promise<void>;
  /** Resolves with the new session's entry; the caller navigates to it. */
  fork(text: string): Promise<SessionEntry>;
};

export type OpenSessionState = Data & Actions;

const EMPTY: Data = {
  id: null, status: 'idle', loadError: null, detail: null, items: [], hasMore: false, loadingOlder: false,
  deltaSnapshot: null, missedVisuals: [], answers: {}, permissions: [], resolutions: {}, summaryState: 'idle',
  activity: null,
};

/* Per-visit bookkeeping that nothing renders from. */
let visit = 0;
let seenTimer: ReturnType<typeof setTimeout> | null = null;
let stopWatchingVisibility: (() => void) | null = null;
let seenArmed = false;
/** The last station as it stood when it was last marked seen (uuid, outcome, end). */
let lastSeenUuid: string | null = null;
let listeners: ReadonlyArray<() => void> = [];

const isVisible = (): boolean => typeof document === 'undefined' || document.visibilityState === 'visible';

function cancelSeenTimer(): void {
  if (seenTimer) clearTimeout(seenTimer);
  seenTimer = null;
  stopWatchingVisibility?.();
  stopWatchingVisibility = null;
}

/**
 * Runs `mark` once the session has been on screen for three seconds in one go
 * (spec §6.3). Time in a background tab does not count: the clock stops when
 * the page is hidden and starts again from zero when it is shown.
 */
function markSeenWhenWatched(mark: () => void): void {
  cancelSeenTimer();
  const start = () => {
    if (seenTimer) clearTimeout(seenTimer);
    seenTimer = isVisible() ? setTimeout(mark, SEEN_DELAY_MS) : null;
  };
  document.addEventListener('visibilitychange', start);
  stopWatchingVisibility = () => document.removeEventListener('visibilitychange', start);
  start();
}

function teardown(): void {
  visit += 1;
  cancelSeenTimer();
  seenArmed = false;
  lastSeenUuid = null;
  for (const off of listeners) off();
  listeners = [];
}

/** `/sessions/<id>` with the id as one path segment, whatever it contains. */
export const sessionPath = (id: string, rest = ''): string => `/sessions/${encodeURIComponent(id)}${rest}`;

function timelinePath(id: string, before?: string): string {
  const query = before === undefined ? '' : `before=${encodeURIComponent(before)}&`;
  return sessionPath(id, `/timeline?${query}limit=${TIMELINE_PAGE}`);
}

const TimelinePageSchema = TimelineItemSchema.array();

/** Replies are checked against the shared schemas before anything renders from them. */
function checked<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new ApiError({ code: 'bad_response', message: "Atrium's server sent a session the app could not read.", status: 200 });
}

async function fetchPage(id: string, before?: string): Promise<TimelineItem[]> {
  return checked(TimelinePageSchema, await api.get<unknown>(timelinePath(id, before)));
}

async function fetchDetail(id: string): Promise<SessionDetail> {
  return checked(SessionDetailSchema, await api.get<unknown>(sessionPath(id)));
}

function fetchSession(id: string): Promise<[SessionDetail, TimelineItem[]]> {
  return Promise.all([fetchDetail(id), fetchPage(id)]);
}

function withEntry(detail: SessionDetail | null, patch: Partial<SessionEntry>): SessionDetail | null {
  return detail ? { ...detail, entry: { ...detail.entry, ...patch } } : detail;
}

function withBrief(detail: SessionDetail | null, patch: Partial<Brief>): SessionDetail | null {
  return detail ? { ...detail, brief: { ...detail.brief, ...patch } } : detail;
}

const RESOLUTION_OF: Record<PermissionDecision['decision'], Resolution> = {
  allow: 'allowed', always: 'allowed', deny: 'denied',
};

/** What one server event does to the data. Events for other sessions change nothing. */
function reduce(state: Data, event: ServerEvent): Partial<Data> | null {
  const id = state.id;
  switch (event.type) {
    case 'sessions.changed': {
      if (id !== null && event.removed.includes(id)) return { status: 'missing' };
      const entry = event.entries.find((e) => e.id === id);
      return entry && state.detail ? { detail: { ...state.detail, entry } } : null;
    }
    case 'timeline.items':
      return event.sessionId === id ? { items: upsertItems(state.items, event.items) } : null;
    case 'timeline.delta':
      return event.sessionId === id ? { items: appendDelta(state.items, event.itemId, event.text, Date.now()) } : null;
    case 'session.activity':
      return event.sessionId === id ? { activity: event.activity } : null;
    case 'brief.changed':
      return event.sessionId === id ? { detail: withBrief(state.detail, event.brief) } : null;
    case 'permission.requested':
      return event.request.sessionId === id ? { permissions: upsertRequest(state.permissions, event.request) } : null;
    case 'permission.resolved':
      return event.sessionId === id
        ? { resolutions: { ...state.resolutions, [event.requestId]: event.outcome } }
        : null;
    case 'summary.ready':
      return event.sessionId === id
        ? { summaryState: 'idle', detail: withBrief(state.detail, { summary: event.summary }) }
        : null;
    case 'summary.failed':
      return event.sessionId === id ? { summaryState: 'failed' } : null;
    default:
      return null;
  }
}

export const useOpenSession = create<OpenSessionState>((set, get) => {
  /** Runs `work` and tells the caller whether this visit is still the current one. */
  const current = (id: string, at: number) => get().id === id && visit === at;

  const adopt = (detail: SessionDetail, page: TimelineItem[], first: boolean) =>
    set((s) => ({
      status: 'ready',
      loadError: null,
      // After a reconnect the turn it described may be over; the next event says what is true now.
      activity: first ? s.activity : null,
      detail,
      items: first ? upsertItems(page, s.items) : mergeRefetched(s.items, page),
      hasMore: first ? page.length >= TIMELINE_PAGE : s.hasMore,
      deltaSnapshot: first ? snapshotDelta(detail.brief) : s.deltaSnapshot,
      missedVisuals: first ? missedVisuals(detail.visuals) : s.missedVisuals,
      permissions: detail.pendingPermissions.reduce(upsertRequest, s.permissions),
      // Whatever was resolved or dropped while the socket was away never told us so.
      resolutions: first ? s.resolutions : settleDropped(s.permissions, s.resolutions, detail.pendingPermissions),
      // A summary answer lost with the socket would leave "pending" forever; the detail carries any that landed.
      summaryState: !first && s.summaryState === 'pending' ? 'idle' : s.summaryState,
    }));

  /**
   * After a reconnect: refetch and merge. Events sent while the socket was down
   * are gone, so the refetched detail and page are the authority for what they cover.
   */
  const refresh = async (id: string, at: number) => {
    canvasFor(id).expectFresh();
    try {
      const [detail, page] = await fetchSession(id);
      if (current(id, at)) adopt(detail, page, false);
    } catch (error) {
      console.error('[open-session] refresh after reconnect failed', error);
    }
  };

  const patchEntry = async (body: PatchSessionBody) => {
    const { id, detail } = get();
    if (!id || !detail) return;
    const before = detail.entry;
    set((s) => ({ detail: withEntry(s.detail, body) }));
    try {
      await api.patch(sessionPath(id), body);
    } catch (error) {
      if (get().id === id) {
        const restore = Object.fromEntries(Object.keys(body).map((key) => [key, before[key as keyof SessionEntry]]));
        set((s) => ({ detail: withEntry(s.detail, restore) }));
      }
      throw error;
    }
  };

  return {
    ...EMPTY,

    async open(id) {
      teardown();
      const at = visit;
      set({ ...EMPTY, id, status: 'loading' });
      liveSocket()?.subscribe(id);
      // The canvas hears events from now on, so a visual drawn while the session is still loading is not lost.
      canvasFor(id).expectFresh();
      const onEvent = (event: ServerEvent) => {
        get().apply(event);
        if ('sessionId' in event && event.sessionId === id) applyCanvasEvent(event);
      };
      listeners = [onServerEvent(onEvent), onLiveReconnect(() => void refresh(id, at))];
      try {
        const [detail, page] = await fetchSession(id);
        if (!current(id, at)) return;
        liveSocket()?.subscribe(id); // the socket may have started after this call (effects run child-first)
        adopt(detail, page, true);
        markSeenWhenWatched(() => void get().markSeen());
      } catch (error) {
        if (!current(id, at)) return;
        const missing = error instanceof ApiError && error.status === 404;
        set({ status: missing ? 'missing' : 'error', loadError: errorMessage(error) });
      }
    },

    close() {
      const { id } = get();
      teardown();
      if (id) liveSocket()?.unsubscribe(id);
      set({ ...EMPTY });
    },

    async loadOlder() {
      const { id, items, hasMore, loadingOlder } = get();
      const first = items[0];
      if (!id || !first || !hasMore || loadingOlder) return;
      const at = visit;
      set({ loadingOlder: true });
      try {
        const older = await fetchPage(id, first.id);
        if (!current(id, at)) return;
        set((s) => ({ items: prependItems(older, s.items), hasMore: older.length >= TIMELINE_PAGE, loadingOlder: false }));
      } catch (error) {
        if (current(id, at)) set({ loadingOlder: false });
        throw error;
      }
    },

    apply(event) {
      const patch = reduce(get(), event);
      if (!patch) return;
      set(patch);
      if (event.type === 'brief.changed' && seenArmed && isVisible()) void get().markSeen();
    },

    async send(text) {
      const id = get().id;
      if (!id) return;
      const { uuid } = await api.post<{ uuid: string }>(sessionPath(id, '/messages'), { text });
      if (get().id !== id) return;
      const pending: TimelineItem = {
        type: 'user', id: uuid, stationUuid: uuid, at: Date.now(), text, kind: 'prompt', pending: true,
      };
      set((s) => (s.items.some((item) => item.id === uuid) ? s : { items: [...s.items, pending] }));
      void get().markSeen();
    },

    async interrupt() {
      const id = get().id;
      if (id) await api.post(sessionPath(id, '/interrupt'));
    },

    async decide(requestId, decision) {
      await api.post(`/permissions/${encodeURIComponent(requestId)}`, decision);
      set((s) => ({
        resolutions: { [requestId]: RESOLUTION_OF[decision.decision], ...s.resolutions },
        answers: decision.answers ? { ...s.answers, [requestId]: decision.answers } : s.answers,
      }));
    },

    async markSeen() {
      const { id, detail } = get();
      cancelSeenTimer();
      if (!id || !detail) return;
      seenArmed = true;
      const last = detail.brief.stations[detail.brief.stations.length - 1];
      // A mark says "seen as it stood then": a turn that has since finished is marked again.
      const key = last ? `${last.uuid}:${last.outcome}:${last.endedAt ?? ''}` : null;
      if (!last || key === lastSeenUuid) return;
      lastSeenUuid = key;
      try {
        await api.post(sessionPath(id, '/seen'), { stationUuid: last.uuid });
      } catch (error) {
        if (lastSeenUuid === key) lastSeenUuid = null;
        console.error('[open-session] could not record the session as seen', error);
      }
    },

    async markUnseen() {
      const id = get().id;
      if (!id) return;
      cancelSeenTimer();
      seenArmed = false;
      lastSeenUuid = null;
      await api.post(sessionPath(id, '/seen'), { stationUuid: null });
    },

    async requestSummary() {
      const id = get().id;
      if (!id || get().summaryState === 'pending') return;
      set({ summaryState: 'pending' });
      try {
        await api.post(sessionPath(id, '/summary'));
      } catch (error) {
        console.error('[open-session] summary request failed', error);
        if (get().id === id) set({ summaryState: 'failed' });
      }
    },

    rename: (title) => patchEntry({ title }),
    setFlags: (flags) => patchEntry(flags),

    async continueHere() {
      const id = get().id;
      if (!id) return;
      const entry = await api.post<SessionEntry>(sessionPath(id, '/continue'));
      if (get().id === id && entry?.id === id) set((s) => ({ detail: withEntry(s.detail, entry) }));
    },

    async fork(text) {
      const id = get().id;
      if (!id) throw new Error('No session is open.');
      return api.post<SessionEntry>(sessionPath(id, '/fork'), { text });
    },
  };
});

export function resetOpenSessionForTests(): void {
  teardown();
  useOpenSession.setState({ ...EMPTY });
}

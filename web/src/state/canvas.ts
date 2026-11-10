/**
 * Canvas state, keyed by session id. `CanvasPanel` hydrates a session from the
 * detail it is given and forwards `visual.changed` events here; everything the
 * owner does on a visual goes out through the actions below.
 *
 * Use `useCanvas(sessionId)` for the slice, `canvasFor(sessionId)` for actions
 * bound to a session, and `useUnviewedCount(sessionId)` to badge the Canvas tab.
 */
import { create } from 'zustand';
import { diffSpec } from '@shared/canvas-diff';
import {
  type CanvasAction, type CanvasTarget, type OptionsSpec, type Positions, type ServerEvent,
  type Visual, type VisualSpec, VisualSchema,
} from '@shared/schema';
import { ApiError, api, errorMessage } from '../api/client';

export const CONFLICT_TEXT = 'Claude updated this while you were editing';
export const SENT_TEXT = 'Sent to Claude';
export const NOT_RUNNING_TEXT = "This session isn't running in Atrium — continue it to use the canvas";

export type UnreadableVisual = { id: string; raw: string };
export type CanvasNotice = { key: number; tone: 'sent' | 'error' | 'conflict'; text: string };

export type CanvasSession = {
  visuals: Record<string, Visual>;
  /** Tab order: oldest first; new visuals are appended. */
  order: string[];
  /** A visual id, or the id of an unreadable visual. */
  selectedId: string | null;
  /** Visuals Claude changed that the owner has not looked at since. */
  unviewed: ReadonlySet<string>;
  /** Per visual: how many owner edits Claude has not been sent. */
  pendingEdits: Record<string, number>;
  unreadable: UnreadableVisual[];
  /** Whether the Canvas tab is on screen. */
  visible: boolean;
  /** The latest confirmation, error or conflict line. */
  notice: CanvasNotice | null;
  /** Per visual: the revision whose change note the owner dismissed. */
  dismissed: Record<string, number>;
  /** Last version of each visual the server confirmed; a failed edit falls back to it. */
  confirmed: Record<string, Visual>;
};

type CanvasStore = { sessions: Record<string, CanvasSession> };

const EMPTY: CanvasSession = {
  visuals: {}, order: [], selectedId: null, unviewed: new Set(), pendingEdits: {},
  unreadable: [], visible: true, notice: null, dismissed: {}, confirmed: {},
};

export const useCanvasStore = create<CanvasStore>(() => ({ sessions: {} }));

let noticeKey = 0;
/** When Claude last drew or redrew each visual during this page's life, for showing an arrival as one. */
let arrivals: Record<string, number> = {};

/** True when Claude drew or redrew this visual within the last `ms` (live, not from the stored session). */
export function arrivedWithin(visualId: string, ms: number): boolean {
  const at = arrivals[visualId];
  return at !== undefined && performance.now() - at <= ms;
}
/** Edits waiting on the server, per `session/visual`, so they go out one at a time. */
let queues: Record<string, Promise<void>> = {};
let waiting: Record<string, number> = {};

export function sessionSlice(sessionId: string): CanvasSession {
  return useCanvasStore.getState().sessions[sessionId] ?? EMPTY;
}

function update(sessionId: string, change: (s: CanvasSession) => Partial<CanvasSession>): void {
  useCanvasStore.setState((state) => {
    const current = state.sessions[sessionId] ?? EMPTY;
    return { sessions: { ...state.sessions, [sessionId]: { ...current, ...change(current) } } };
  });
}

const pendingCount = (v: Visual): number => diffSpec(v.kind, v.agentSpec, v.spec).length;

function without(set: ReadonlySet<string>, id: string | null): ReadonlySet<string> {
  if (id === null || !set.has(id)) return set;
  return new Set([...set].filter((x) => x !== id));
}

/** The slice with `visual` shown; `fromServer` also records it as the confirmed version. */
function withVisual(s: CanvasSession, visual: Visual, fromServer: boolean): Partial<CanvasSession> {
  return {
    visuals: { ...s.visuals, [visual.id]: visual },
    order: s.order.includes(visual.id) ? s.order : [...s.order, visual.id],
    pendingEdits: { ...s.pendingEdits, [visual.id]: pendingCount(visual) },
    confirmed: fromServer ? { ...s.confirmed, [visual.id]: visual } : s.confirmed,
    selectedId: s.selectedId ?? visual.id,
  };
}

function notify(sessionId: string, tone: CanvasNotice['tone'], text: string): void {
  noticeKey += 1;
  const notice = { key: noticeKey, tone, text };
  update(sessionId, () => ({ notice }));
}

function hydrate(sessionId: string, visuals: readonly Visual[], unreadable: readonly UnreadableVisual[] = []): void {
  update(sessionId, (s) => {
    const fresh = visuals.filter((v) => (s.visuals[v.id]?.revision ?? -1) < v.revision);
    const merged = fresh.reduce<CanvasSession>((acc, v) => ({ ...acc, ...withVisual(acc, v, true) }), s);
    const ids = new Set([...merged.order, ...unreadable.map((u) => u.id)]);
    const selectedId = merged.selectedId !== null && ids.has(merged.selectedId)
      ? merged.selectedId
      : merged.order[0] ?? unreadable[0]?.id ?? null;
    return { ...merged, unreadable: [...unreadable], selectedId };
  });
}

function applyVisual(sessionId: string, visual: Visual): void {
  const key = `${sessionId}/${visual.id}`;
  let overUnsent = false;
  update(sessionId, (s) => {
    const local = s.visuals[visual.id];
    if (local && visual.revision < local.revision) return {};
    // Our own edit echoed back while later edits are still queued: note it, keep what is on screen.
    if (visual.origin === 'owner' && (waiting[key] ?? 0) > 0) {
      return { confirmed: { ...s.confirmed, [visual.id]: visual } };
    }
    const next = withVisual(s, visual, true);
    const looking = s.visible && next.selectedId === visual.id;
    const isNews = visual.origin === 'agent' && (!local || visual.revision > local.revision);
    // Claude redrew a visual the owner had edits on that it was never sent: say so, never swap it silently.
    overUnsent = isNews && (s.pendingEdits[visual.id] ?? 0) > 0;
    if (isNews) arrivals = { ...arrivals, [visual.id]: performance.now() };
    return { ...next, unviewed: isNews && !looking ? new Set([...s.unviewed, visual.id]) : s.unviewed };
  });
  if (overUnsent) notify(sessionId, 'conflict', CONFLICT_TEXT);
}

function apply(event: ServerEvent): void {
  if (event.type === 'visual.changed') applyVisual(event.sessionId, event.visual);
}

function select(sessionId: string, id: string): void {
  update(sessionId, (s) => ({ selectedId: id, unviewed: s.visible ? without(s.unviewed, id) : s.unviewed }));
}

function setVisible(sessionId: string, visible: boolean): void {
  update(sessionId, (s) => ({ visible, unviewed: visible ? without(s.unviewed, s.selectedId) : s.unviewed }));
}

function reportFailure(sessionId: string, error: unknown): void {
  const notRunning = error instanceof ApiError && error.code === 'not_running';
  if (!notRunning) console.error('[canvas] request failed', error);
  notify(sessionId, 'error', notRunning ? NOT_RUNNING_TEXT : errorMessage(error));
}

/** Sends one owner action. Resolves with the visual as the server left it, or null when it failed. */
async function feedback(sessionId: string, visualId: string, action: CanvasAction): Promise<{ visual: Visual | null } | null> {
  try {
    const reply = await api.post<{ uuid: string; visual?: unknown }>(`/sessions/${sessionId}/canvas/feedback`, { visualId, action });
    const parsed = VisualSchema.safeParse(reply?.visual);
    notify(sessionId, 'sent', SENT_TEXT);
    return { visual: parsed.success ? parsed.data : null };
  } catch (error) {
    reportFailure(sessionId, error);
    return null;
  }
}

async function ask(sessionId: string, visualId: string, target: CanvasTarget, text: string): Promise<boolean> {
  return (await feedback(sessionId, visualId, { type: 'ask', target, text })) !== null;
}

async function choose(sessionId: string, visualId: string, optionId: string, note?: string): Promise<boolean> {
  const sent = await feedback(sessionId, visualId, { type: 'choose', optionId, ...(note ? { note } : {}) });
  if (!sent) return false;
  // The server records the choice and returns the visual; without one, show the choice from what was sent.
  update(sessionId, (s) => {
    if (sent.visual) return withVisual(s, sent.visual, true);
    const v = s.visuals[visualId];
    if (!v || v.kind !== 'options') return {};
    const chosen = (spec: OptionsSpec): OptionsSpec => ({ ...spec, chosen: optionId });
    return withVisual(s, { ...v, spec: chosen(v.spec), agentSpec: chosen(v.agentSpec) }, false);
  });
  return true;
}

/** Approving with unsent edits sends the edits first, so Claude approves the plan the owner sees. */
async function approvePlan(sessionId: string, visualId: string, note?: string): Promise<boolean> {
  await queues[`${sessionId}/${visualId}`];
  if ((sessionSlice(sessionId).pendingEdits[visualId] ?? 0) > 0 && !(await sendEdits(sessionId, visualId))) return false;
  return (await feedback(sessionId, visualId, { type: 'approve_plan', ...(note ? { note } : {}) })) !== null;
}

/** The visuals the server says remain; the server sends no event for a removal. */
function keepOnly(sessionId: string, remaining: readonly Visual[]): void {
  update(sessionId, (s) => {
    const ids = new Set(remaining.map((v) => v.id));
    const order = s.order.filter((id) => ids.has(id));
    const visuals = Object.fromEntries(Object.entries(s.visuals).filter(([id]) => ids.has(id)));
    const selectedId = s.selectedId !== null && (ids.has(s.selectedId) || s.unreadable.some((u) => u.id === s.selectedId))
      ? s.selectedId
      : order.at(-1) ?? s.unreadable[0]?.id ?? null;
    return { visuals, order, selectedId, unviewed: new Set([...s.unviewed].filter((id) => ids.has(id))) };
  });
  hydrate(sessionId, remaining, sessionSlice(sessionId).unreadable);
}

/** Delete a visual for good; the list shown becomes what the server says remains. */
async function deleteVisual(sessionId: string, visualId: string): Promise<boolean> {
  try {
    const remaining = await api.delete<unknown>(`/sessions/${sessionId}/visuals/${visualId}`);
    const parsed = VisualSchema.array().safeParse(remaining);
    if (!parsed.success) throw new ApiError({ code: 'bad_response', message: "Atrium's server sent a canvas the app could not read.", status: 200 });
    keepOnly(sessionId, parsed.data);
    return true;
  } catch (error) {
    reportFailure(sessionId, error);
    return false;
  }
}

function conflictVisual(error: unknown): Visual | null {
  if (!(error instanceof ApiError) || error.code !== 'conflict') return null;
  const parsed = VisualSchema.safeParse(error.data);
  return parsed.success ? parsed.data : null;
}

function settleFailedEdit(sessionId: string, visualId: string, error: unknown): void {
  const theirs = conflictVisual(error);
  if (theirs) {
    update(sessionId, (s) => withVisual(s, theirs, true));
    notify(sessionId, 'conflict', CONFLICT_TEXT);
    return;
  }
  update(sessionId, (s) => {
    const last = s.confirmed[visualId];
    return last ? withVisual(s, last, false) : {};
  });
  if (error instanceof ApiError && error.code === 'no_changes') return;
  reportFailure(sessionId, error);
}

async function putEdit(sessionId: string, visualId: string, spec: VisualSpec, positions?: Positions): Promise<void> {
  const key = `${sessionId}/${visualId}`;
  const base = sessionSlice(sessionId).confirmed[visualId] ?? sessionSlice(sessionId).visuals[visualId];
  try {
    if (!base) return;
    const body = { spec, ...(positions ? { positions } : {}), baseRevision: base.revision };
    const saved = await api.put<Visual>(`/sessions/${sessionId}/visuals/${visualId}`, body);
    const last = (waiting[key] ?? 0) <= 1;
    // With later edits still queued, keep what is on screen and only move the confirmed version on.
    update(sessionId, (s) => (last ? withVisual(s, saved, true) : { confirmed: { ...s.confirmed, [visualId]: saved } }));
  } catch (error) {
    settleFailedEdit(sessionId, visualId, error);
  } finally {
    waiting = { ...waiting, [key]: Math.max(0, (waiting[key] ?? 1) - 1) };
  }
}

/** Shows the edit at once, then PUTs it after any earlier edit to the same visual has settled. */
function editSpec(sessionId: string, visualId: string, nextSpec: VisualSpec, positions?: Positions): Promise<void> {
  const current = sessionSlice(sessionId).visuals[visualId];
  if (!current) return Promise.resolve();
  const optimistic = { ...current, spec: nextSpec, positions: positions ?? current.positions } as Visual;
  update(sessionId, (s) => withVisual(s, optimistic, false));
  const key = `${sessionId}/${visualId}`;
  waiting = { ...waiting, [key]: (waiting[key] ?? 0) + 1 };
  const run = (queues[key] ?? Promise.resolve()).then(() => putEdit(sessionId, visualId, nextSpec, positions));
  queues = { ...queues, [key]: run };
  return run;
}

async function sendEdits(sessionId: string, visualId: string): Promise<boolean> {
  await queues[`${sessionId}/${visualId}`];
  const sent = await feedback(sessionId, visualId, { type: 'send_edits' });
  if (!sent) return false;
  // What Claude has now been sent becomes the baseline for the next set of edits.
  update(sessionId, (s) => {
    if (sent.visual) return withVisual(s, sent.visual, true);
    const v = s.visuals[visualId];
    return v ? withVisual(s, { ...v, agentSpec: v.spec } as Visual, false) : {};
  });
  return true;
}

function discardEdits(sessionId: string, visualId: string): Promise<void> {
  const v = sessionSlice(sessionId).visuals[visualId];
  return v ? editSpec(sessionId, visualId, v.agentSpec) : Promise.resolve();
}

function dismissChange(sessionId: string, visualId: string): void {
  update(sessionId, (s) => {
    const v = s.visuals[visualId];
    return v ? { dismissed: { ...s.dismissed, [visualId]: v.revision } } : {};
  });
}

function clearNotice(sessionId: string, key?: number): void {
  update(sessionId, (s) => (key === undefined || s.notice?.key === key ? { notice: null } : {}));
}

/** The canvas actions, bound to one session. */
export function canvasFor(sessionId: string) {
  return {
    hydrate: (visuals: readonly Visual[], unreadable?: readonly UnreadableVisual[]) => hydrate(sessionId, visuals, unreadable),
    /** Feed every server event; events for other sessions are ignored. */
    apply: (event: ServerEvent) => {
      if (event.type === 'visual.changed' && event.sessionId === sessionId) apply(event);
    },
    select: (id: string) => select(sessionId, id),
    setVisible: (visible: boolean) => setVisible(sessionId, visible),
    ask: (visualId: string, target: CanvasTarget, text: string) => ask(sessionId, visualId, target, text),
    choose: (visualId: string, optionId: string, note?: string) => choose(sessionId, visualId, optionId, note),
    approvePlan: (visualId: string, note?: string) => approvePlan(sessionId, visualId, note),
    editSpec: (visualId: string, nextSpec: VisualSpec, positions?: Positions) => editSpec(sessionId, visualId, nextSpec, positions),
    sendEdits: (visualId: string) => sendEdits(sessionId, visualId),
    discardEdits: (visualId: string) => discardEdits(sessionId, visualId),
    deleteVisual: (visualId: string) => deleteVisual(sessionId, visualId),
    dismissChange: (visualId: string) => dismissChange(sessionId, visualId),
    /** Show a line in the panel (used for messages sent through `onSend`). */
    notify: (tone: CanvasNotice['tone'], text: string) => notify(sessionId, tone, text),
    clearNotice: (key?: number) => clearNotice(sessionId, key),
  };
}
export type CanvasActions = ReturnType<typeof canvasFor>;

/** One session's canvas. The object is stable until something in it changes. */
export function useCanvas(sessionId: string): CanvasSession {
  return useCanvasStore((state) => state.sessions[sessionId] ?? EMPTY);
}

export function unviewedCount(sessionId: string): number {
  return sessionSlice(sessionId).unviewed.size;
}

/** How many visuals Claude changed since the owner last looked; for a badge on the Canvas tab. */
export function useUnviewedCount(sessionId: string): number {
  return useCanvasStore((state) => state.sessions[sessionId]?.unviewed.size ?? 0);
}

export function resetCanvasForTests(): void {
  useCanvasStore.setState({ sessions: {} });
  queues = {};
  waiting = {};
  arrivals = {};
  noticeKey = 0;
}

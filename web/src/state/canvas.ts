/**
 * Canvas state, keyed by session id. The store keeps a session current from
 * the detail it is hydrated with and from `visual.changed` / `visual.removed`
 * events (the open session forwards them from the moment it is opened);
 * everything the owner does on a visual goes out through the actions below.
 *
 * Use `useCanvas(sessionId)` for the slice, `canvasFor(sessionId)` for actions
 * bound to a session, and `useUnviewedCount(sessionId)` to badge the Canvas tab.
 */
import {
  type CanvasAction, type CanvasTarget, type OptionsSpec, type Positions, type ServerEvent,
  type Visual, type VisualSpec, VisualSchema,
} from '@shared/schema';
import { ApiError, api, errorMessage } from '../api/client';
import {
  CONFLICT_TEXT, type CanvasNotice, type CanvasSession, EMPTY, type UnreadableVisual, applyVisual, expectFresh,
  hydrate, isVisualEvent, notify, removeVisuals, resetCanvasStoreForTests, select, sessionSlice, setVisible, update,
  useCanvasStore, withVisual,
} from './canvas-store';

export { CONFLICT_TEXT, arrivedWithin, sessionSlice, useCanvasStore } from './canvas-store';
export type { CanvasNotice, CanvasSession, UnreadableVisual } from './canvas-store';

export const SENT_TEXT = 'Sent to Claude';
export const NOT_RUNNING_TEXT = "This session isn't running in Atrium — continue it to use the canvas";

/** Edits waiting on the server, per `session/visual`, so they go out one at a time. */
let queues: Record<string, Promise<void>> = {};
let waiting: Record<string, number> = {};

const visualPath = (sessionId: string, visualId: string): string =>
  `/sessions/${encodeURIComponent(sessionId)}/visuals/${encodeURIComponent(visualId)}`;

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

/** A visual the server deleted: off the canvas, with nothing left queued for it. */
function removeVisual(sessionId: string, visualId: string): void {
  const key = `${sessionId}/${visualId}`;
  queues = without(queues, key);
  waiting = without(waiting, key);
  removeVisuals(sessionId, [visualId]);
}

/** What one server event does to the canvas of the session it names. */
export function applyCanvasEvent(event: ServerEvent): void {
  if (event.type === 'visual.changed') {
    applyVisual(event.sessionId, event.visual, waiting[`${event.sessionId}/${event.visual.id}`] ?? 0);
  } else if (event.type === 'visual.removed') {
    removeVisual(event.sessionId, event.visualId);
  }
}

function reportFailure(sessionId: string, error: unknown): void {
  const notRunning = error instanceof ApiError && error.code === 'not_running';
  if (!notRunning) console.error('[canvas] request failed', error);
  notify(sessionId, 'error', notRunning ? NOT_RUNNING_TEXT : errorMessage(error));
}

/** Sends one owner action. Resolves with the visual as the server left it, or null when it failed. */
async function feedback(sessionId: string, visualId: string, action: CanvasAction): Promise<{ visual: Visual | null } | null> {
  try {
    const reply = await api.post<{ uuid: string; visual?: unknown }>(`/sessions/${encodeURIComponent(sessionId)}/canvas/feedback`, { visualId, action });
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
  const sent = await feedback(sessionId, visualId, { type: 'approve_plan', ...(note ? { note } : {}) });
  if (sent === null) return false;
  // Remembered against the revision approved, so the footer can say so until the plan changes.
  update(sessionId, (s) => {
    const revision = (sent.visual ?? s.visuals[visualId])?.revision;
    const next = sent.visual ? withVisual(s, sent.visual, true) : {};
    return revision === undefined ? next : { ...next, approved: { ...s.approved, [visualId]: revision } };
  });
  return true;
}

/** The visuals the server says remain after a delete. */
function keepOnly(sessionId: string, remaining: readonly Visual[]): void {
  const ids = new Set(remaining.map((v) => v.id));
  for (const id of sessionSlice(sessionId).order.filter((held) => !ids.has(held))) removeVisual(sessionId, id);
  hydrate(sessionId, remaining, sessionSlice(sessionId).unreadable);
}

/** Delete a visual for good; the list shown becomes what the server says remains. */
async function deleteVisual(sessionId: string, visualId: string): Promise<boolean> {
  try {
    const remaining = await api.delete<unknown>(visualPath(sessionId, visualId));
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
    const saved = await api.put<Visual>(visualPath(sessionId, visualId), body);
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
  // An edit changes the plan that was approved.
  update(sessionId, (s) => ({ ...withVisual(s, optimistic, false), approved: without(s.approved, visualId) }));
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
      if (isVisualEvent(event) && event.sessionId === sessionId) applyCanvasEvent(event);
    },
    /** Call before fetching a fresh detail; the hydrate that follows drops what that detail no longer lists. */
    expectFresh: () => expectFresh(sessionId),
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
  resetCanvasStoreForTests();
  queues = {};
  waiting = {};
}

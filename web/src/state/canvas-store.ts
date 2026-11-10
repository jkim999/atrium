/**
 * The canvas store itself: one slice per session, what arrives from the server
 * (the session detail and `visual.changed` / `visual.removed` events), and
 * which visuals the owner has not looked at. The owner's actions are in
 * `canvas.ts`, which is what the rest of the app imports.
 */
import { create } from 'zustand';
import { diffSpec } from '@shared/canvas-diff';
import type { ServerEvent, Visual } from '@shared/schema';
import { forgetVisual, markViewed, resetViewedForTests, viewedRevision } from './viewed-visuals';

export const CONFLICT_TEXT = 'Claude updated this while you were editing';

export type UnreadableVisual = { id: string; raw: string };
export type CanvasNotice = { key: number; tone: 'sent' | 'error' | 'conflict'; text: string };

export type CanvasSession = {
  visuals: Record<string, Visual>;
  /** Tab order: oldest first; new visuals are appended. */
  order: string[];
  /** A visual id, or the id of an unreadable visual. */
  selectedId: string | null;
  /** Visuals whose current revision is newer than the one the owner last looked at in this browser. */
  unviewed: ReadonlySet<string>;
  /** Per visual: how many owner edits Claude has not been sent. */
  pendingEdits: Record<string, number>;
  unreadable: UnreadableVisual[];
  /** Whether the Canvas tab is on screen. False until the panel says otherwise. */
  visible: boolean;
  /** The latest confirmation, error or conflict line. */
  notice: CanvasNotice | null;
  /** Per visual: the revision whose change note the owner dismissed. */
  dismissed: Record<string, number>;
  /** Last version of each visual the server confirmed; a failed edit falls back to it. */
  confirmed: Record<string, Visual>;
  /** Per plan: the revision the owner approved, until the plan changes. */
  approved: Record<string, number>;
};

type CanvasStore = { sessions: Record<string, CanvasSession> };

export const EMPTY: CanvasSession = {
  visuals: {}, order: [], selectedId: null, unviewed: new Set(), pendingEdits: {},
  unreadable: [], visible: false, notice: null, dismissed: {}, confirmed: {}, approved: {},
};

export const useCanvasStore = create<CanvasStore>(() => ({ sessions: {} }));

let noticeKey = 0;
/** When Claude last drew or redrew each visual during this page's life, for showing an arrival as one. */
let arrivals: Record<string, number> = {};
/** Per session: the visuals held when a fresh detail was asked for; one the reply does not list is gone. */
let awaited: Record<string, ReadonlySet<string>> = {};

/** True when Claude drew or redrew this visual within the last `ms` (live, not from the stored session). */
export function arrivedWithin(visualId: string, ms: number): boolean {
  const at = arrivals[visualId];
  return at !== undefined && performance.now() - at <= ms;
}

export function sessionSlice(sessionId: string): CanvasSession {
  return useCanvasStore.getState().sessions[sessionId] ?? EMPTY;
}

/**
 * Keeps the viewed marks and the unviewed set true to the slice: the visual
 * on screen is viewed at its current revision, and every other visual is
 * unviewed exactly when its revision is newer than its mark.
 */
function withViews(sessionId: string, s: CanvasSession): CanvasSession {
  const looking = s.visible && s.selectedId !== null ? s.visuals[s.selectedId] : undefined;
  if (looking) markViewed(sessionId, looking.id, looking.revision);
  const unviewed = s.order.filter((id) => {
    const visual = s.visuals[id];
    return visual !== undefined && visual.revision > viewedRevision(sessionId, id);
  });
  const same = unviewed.length === s.unviewed.size && unviewed.every((id) => s.unviewed.has(id));
  return same ? s : { ...s, unviewed: new Set(unviewed) };
}

export function update(sessionId: string, change: (s: CanvasSession) => Partial<CanvasSession>): void {
  useCanvasStore.setState((state) => {
    const current = state.sessions[sessionId] ?? EMPTY;
    return { sessions: { ...state.sessions, [sessionId]: withViews(sessionId, { ...current, ...change(current) }) } };
  });
}

const pendingCount = (v: Visual): number => diffSpec(v.kind, v.agentSpec, v.spec).length;

/** The slice with `visual` shown; `fromServer` also records it as the confirmed version. */
export function withVisual(s: CanvasSession, visual: Visual, fromServer: boolean): Partial<CanvasSession> {
  // A revision the owner made is one they have seen.
  if (fromServer && visual.origin === 'owner') markViewed(visual.sessionId, visual.id, visual.revision);
  return {
    visuals: { ...s.visuals, [visual.id]: visual },
    order: s.order.includes(visual.id) ? s.order : [...s.order, visual.id],
    pendingEdits: { ...s.pendingEdits, [visual.id]: pendingCount(visual) },
    confirmed: fromServer ? { ...s.confirmed, [visual.id]: visual } : s.confirmed,
    selectedId: s.selectedId ?? visual.id,
  };
}

export function notify(sessionId: string, tone: CanvasNotice['tone'], text: string): void {
  noticeKey += 1;
  const notice = { key: noticeKey, tone, text };
  update(sessionId, () => ({ notice }));
}

const omit = <T,>(record: Record<string, T>, gone: ReadonlySet<string>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => !gone.has(id)));

/** The slice without these visuals; the selection moves to the newest that is left. */
function withoutVisuals(s: CanvasSession, ids: readonly string[]): CanvasSession {
  const gone = new Set(ids.filter((id) => s.visuals[id] !== undefined || s.order.includes(id)));
  if (gone.size === 0) return s;
  const order = s.order.filter((id) => !gone.has(id));
  const selectedId = s.selectedId !== null && !gone.has(s.selectedId)
    ? s.selectedId
    : order.at(-1) ?? s.unreadable[0]?.id ?? null;
  return {
    ...s, order, selectedId, visuals: omit(s.visuals, gone), pendingEdits: omit(s.pendingEdits, gone),
    confirmed: omit(s.confirmed, gone), dismissed: omit(s.dismissed, gone), approved: omit(s.approved, gone),
  };
}

/** Drop visuals the server no longer has, with what this browser remembered about them. */
export function removeVisuals(sessionId: string, ids: readonly string[]): void {
  for (const id of ids) forgetVisual(sessionId, id);
  update(sessionId, (s) => withoutVisuals(s, ids));
}

/**
 * A fresh detail is on its way (the session was opened, or the socket came
 * back): whatever is held now and missing from that detail was removed while
 * nobody was listening. Visuals that arrive by event in the meantime are kept.
 */
export function expectFresh(sessionId: string): void {
  awaited = { ...awaited, [sessionId]: new Set(sessionSlice(sessionId).order) };
}

export function hydrate(sessionId: string, visuals: readonly Visual[], unreadable: readonly UnreadableVisual[] = []): void {
  const listed = new Set(visuals.map((v) => v.id));
  const gone = [...(awaited[sessionId] ?? [])].filter((id) => !listed.has(id));
  awaited = omit(awaited, new Set([sessionId]));
  for (const id of gone) forgetVisual(sessionId, id);
  update(sessionId, (held) => {
    const s = withoutVisuals(held, gone);
    const fresh = visuals.filter((v) => (s.visuals[v.id]?.revision ?? -1) < v.revision);
    const merged = fresh.reduce<CanvasSession>((acc, v) => ({ ...acc, ...withVisual(acc, v, true) }), s);
    const ids = new Set([...merged.order, ...unreadable.map((u) => u.id)]);
    const selectedId = merged.selectedId !== null && ids.has(merged.selectedId)
      ? merged.selectedId
      : merged.order[0] ?? unreadable[0]?.id ?? null;
    return { ...merged, unreadable: [...unreadable], selectedId };
  });
}

/** `waitingEdits` says how many of the owner's own edits to this visual are still queued. */
export function applyVisual(sessionId: string, visual: Visual, waitingEdits: number): void {
  let overUnsent = false;
  update(sessionId, (s) => {
    const local = s.visuals[visual.id];
    if (local && visual.revision < local.revision) return {};
    // Our own edit echoed back while later edits are still queued: note it, keep what is on screen.
    if (visual.origin === 'owner' && waitingEdits > 0) {
      return { confirmed: { ...s.confirmed, [visual.id]: visual } };
    }
    const isNews = visual.origin === 'agent' && (!local || visual.revision > local.revision);
    // Claude redrew a visual the owner had edits on that it was never sent: say so, never swap it silently.
    overUnsent = isNews && (s.pendingEdits[visual.id] ?? 0) > 0;
    if (isNews) arrivals = { ...arrivals, [visual.id]: performance.now() };
    return withVisual(s, visual, true);
  });
  if (overUnsent) notify(sessionId, 'conflict', CONFLICT_TEXT);
}

export function select(sessionId: string, id: string): void {
  update(sessionId, () => ({ selectedId: id }));
}

export function setVisible(sessionId: string, visible: boolean): void {
  update(sessionId, () => ({ visible }));
}

export type VisualEvent = Extract<ServerEvent, { type: 'visual.changed' | 'visual.removed' }>;

export const isVisualEvent = (event: ServerEvent): event is VisualEvent =>
  event.type === 'visual.changed' || event.type === 'visual.removed';

export function resetCanvasStoreForTests(): void {
  useCanvasStore.setState({ sessions: {} });
  resetViewedForTests();
  arrivals = {};
  awaited = {};
  noticeKey = 0;
}

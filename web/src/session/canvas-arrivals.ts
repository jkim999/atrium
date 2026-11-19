import { useEffect, useRef } from 'react';
import { canvasFor, sessionSlice, useCanvas } from '../state/canvas';
import { startedHereWithin } from '../state/started-here';
import { onServerEvent } from '../state/live';
import { isTextField } from './format';
import type { PanelState } from './panel-prefs';

/** After the owner picks a tab themselves, the panel is left alone for this long. */
export const MANUAL_TAB_GRACE_MS = 10_000;
/** A session this page started this recently is the new-session flow: its first drawing is brought forward. */
export const NEW_SESSION_MS = 30_000;

/**
 * True while the owner has words in the field they are focused in. An empty
 * focused field does not count: after sending a prompt the composer keeps
 * focus, and that is exactly when a drawing should be brought forward.
 */
function isWriting(): boolean {
  const el = document.activeElement;
  if (!isTextField(el)) return false;
  const value = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el?.textContent ?? '');
  return value.trim() !== '';
}

/**
 * When Claude draws or redraws a visual while the owner is reading the Brief,
 * bring the Canvas forward — unless that would be rude: they are in the middle of typing, they
 * just chose a tab themselves, or the panel is hidden (the badge on its
 * control says something arrived; it is not opened for them).
 */
export function useCanvasArrivals(sessionId: string, panel: PanelState): void {
  const latest = useRef(panel);
  latest.current = panel;
  /** Whether bringing the Canvas forward now would be welcome. */
  const welcome = (): boolean => {
    const now = latest.current;
    if (now.collapsed || now.tab !== 'brief' || isWriting()) return false;
    return Date.now() - now.manualTabAt() >= MANUAL_TAB_GRACE_MS;
  };

  /**
   * The Canvas is already showing another visual. A visual drawn for the first time takes its
   * place (the owner asked for it a moment ago, and a dot on a tab is easy to miss); a redraw of
   * one they are not looking at only marks its tab. Never while they have unsent edits or are typing.
   */
  const welcomeBesideAnother = (revision: number): boolean => {
    const now = latest.current;
    if (now.collapsed || now.tab !== 'canvas' || revision !== 1 || isWriting()) return false;
    const { selectedId, pendingEdits } = sessionSlice(sessionId);
    return selectedId === null || (pendingEdits[selectedId] ?? 0) === 0;
  };

  // The new-session flow: the first prompt drew something, and it may already have been
  // there when this view opened (in the session detail) rather than arriving as an event.
  const unviewed = useCanvas(sessionId).unviewed;
  useEffect(() => {
    if (unviewed.size === 0 || !startedHereWithin(sessionId, NEW_SESSION_MS) || !welcome()) return;
    const { order, visuals } = sessionSlice(sessionId);
    const drawn = order.findLast((id) => unviewed.has(id) && visuals[id]?.origin === 'agent');
    if (drawn === undefined) return;
    canvasFor(sessionId).select(drawn);
    latest.current.showTab('canvas');
    // `welcome` reads refs; the effect runs when the unviewed set changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unviewed, sessionId]);

  useEffect(
    () => onServerEvent((event) => {
      if (event.type !== 'visual.changed' || event.sessionId !== sessionId || event.visual.origin !== 'agent') return;
      if (welcome()) {
        canvasFor(sessionId).select(event.visual.id);
        latest.current.showTab('canvas');
      } else if (welcomeBesideAnother(event.visual.revision)) {
        canvasFor(sessionId).select(event.visual.id);
      }
    }),
    // `welcome` reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionId],
  );
}

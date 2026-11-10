import { useEffect, useRef } from 'react';
import { canvasFor } from '../state/canvas';
import { onServerEvent } from '../state/live';
import { isTextField } from './format';
import type { PanelState } from './panel-prefs';

/** After the owner picks a tab themselves, the panel is left alone for this long. */
export const MANUAL_TAB_GRACE_MS = 10_000;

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
  useEffect(
    () => onServerEvent((event) => {
      if (event.type !== 'visual.changed' || event.sessionId !== sessionId || event.visual.origin !== 'agent') return;
      const now = latest.current;
      if (now.collapsed || now.tab !== 'brief') return;
      if (isWriting()) return;
      if (Date.now() - now.manualTabAt() < MANUAL_TAB_GRACE_MS) return;
      canvasFor(sessionId).select(event.visual.id);
      now.showTab('canvas');
    }),
    [sessionId],
  );
}

/**
 * Motion, shared. Motion here explains a change of state and nothing else:
 * short, ease-out, interruptible, transform and opacity only. Anything the
 * owner repeats from the keyboard does not animate at all.
 *
 * Simple enter and press transitions live in the stylesheets. This module is for the
 * parts a stylesheet cannot do: knowing whether motion is wanted, keeping a
 * leaving element mounted for its exit, and starting a compositor animation
 * from a measured position.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/* Curves and durations; `--ease-*` and `--dur-*` in tokens.css are the same values for stylesheets. */

/** Entering, leaving, and anything answering the owner: starts fast. */
export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** A measured move that may be retargeted mid-flight: quick off the mark, long settle, no overshoot. */
export const EASE_GLIDE = 'cubic-bezier(0.32, 0.72, 0, 1)';

/** Milliseconds. Exits are shorter than entrances. */
export const DUR = { press: 100, exit: 100, fast: 150, base: 220, move: 260 } as const;

const REDUCE = '(prefers-reduced-motion: reduce)';

function query(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(REDUCE) : null;
}

/**
 * True when movement may be shown. Where the preference cannot be read (a test
 * DOM) the answer is no, so nothing there ever waits on an animation.
 */
export function motionAllowed(): boolean {
  const media = query();
  return media !== null && !media.matches;
}

function subscribe(notify: () => void): () => void {
  const media = query();
  media?.addEventListener?.('change', notify);
  return () => media?.removeEventListener?.('change', notify);
}

/** True when the owner asked for reduced motion (or the preference is unknowable). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => !motionAllowed(), () => true);
}

/**
 * Starts a compositor animation, or does nothing where motion is off or the
 * element cannot animate. The element's own style is the resting state, so a
 * cancelled or finished animation always lands where the layout says.
 */
export function play(element: Element | null | undefined, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  if (!element || typeof element.animate !== 'function' || !motionAllowed()) return null;
  return element.animate(keyframes, options);
}

/** Cancels this module's running animations of one kind on an element. */
export function cancel(element: Element, id: string): void {
  if (typeof element.getAnimations !== 'function') return;
  for (const animation of element.getAnimations()) if (animation.id === id) animation.cancel();
}

/** How far an element is currently drawn from its resting place by a running transform. */
export function liveOffset(element: Element): { x: number; y: number } {
  const value = getComputedStyle(element).transform;
  if (!value || value === 'none' || typeof DOMMatrixReadOnly === 'undefined') return { x: 0, y: 0 };
  const matrix = new DOMMatrixReadOnly(value);
  return { x: matrix.m41, y: matrix.m42 };
}

/* ---------- Was that the keyboard? ---------- */

const KEY_WINDOW_MS = 150;
let lastKeyAt = Number.NEGATIVE_INFINITY;
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => {
    lastKeyAt = performance.now();
  }, true);
  document.addEventListener('pointerdown', () => {
    lastKeyAt = Number.NEGATIVE_INFINITY;
  }, true);
}

/**
 * True when the change being rendered follows a key press. Shortcuts are used
 * all day and must answer at once, so what they cause never animates.
 */
export function keyboardInitiated(): boolean {
  return performance.now() - lastKeyAt < KEY_WINDOW_MS;
}

/* ---------- Presence ---------- */

export type Presence = {
  /** Render the element. */
  present: boolean;
  /** It is on its way out: style the exit, and take it out of reach. */
  closing: boolean;
};

/**
 * Keeps an element mounted for `exitMs` after `open` goes false so its exit
 * can run. Opening again during the exit simply stops the countdown; a CSS
 * transition then reverses from wherever it had got to.
 */
export function usePresence(open: boolean, exitMs: number): Presence {
  const [was, setWas] = useState(open);
  const [closing, setClosing] = useState(false);
  if (was !== open) {
    setWas(open);
    setClosing(!open && exitMs > 0 && motionAllowed());
  }
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(false), exitMs);
    return () => clearTimeout(timer);
  }, [closing, exitMs]);
  const leaving = closing && !open;
  return { present: open || leaving, closing: leaving };
}

/**
 * The items that have just left a keyed list, kept for `ms` so they can fade
 * before they go. Returns only the ghosts; draw them after the live items.
 */
export function useLingering<T extends { id: string }>(items: readonly T[], linger: boolean, ms: number): T[] {
  const key = items.map((item) => item.id).join('\n');
  const [seen, setSeen] = useState(key);
  const [ghosts, setGhosts] = useState<T[]>([]);
  const latest = useRef(items);
  if (seen !== key) {
    setSeen(key);
    const ids = new Set(items.map((item) => item.id));
    const gone = linger && motionAllowed() ? latest.current.filter((item) => !ids.has(item.id)) : [];
    const kept = ghosts.filter((ghost) => !ids.has(ghost.id) && !gone.some((item) => item.id === ghost.id));
    if (gone.length > 0 || ghosts.length > 0) setGhosts([...kept, ...gone]);
  }
  useEffect(() => {
    latest.current = items;
  });
  useEffect(() => {
    if (ghosts.length === 0) return;
    const timer = setTimeout(() => setGhosts([]), ms);
    return () => clearTimeout(timer);
  }, [ghosts, ms]);
  return ghosts;
}

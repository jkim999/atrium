/**
 * How a diagram moves when Claude revises it, so a revision reads as a change
 * to the same picture: plates glide to their new places, new ones come in,
 * removed ones fade before they go, and the lines are redrawn as the plates
 * land. The same happens when the stage is resized enough to turn the
 * diagram the other way.
 *
 * The movement is a CSS transition on React Flow's own node transform, switched
 * on by `.diagram[data-motion]` for the length of one move only. Outside that
 * window (and always for a plate being dragged) nodes follow their position
 * directly, so a drag is never smoothed and a transition never fights one.
 */
import type { Node } from '@xyflow/react';
import { useEffect, useState } from 'react';
import { arrivedWithin } from '../../state/canvas';
import { DUR, keyboardInitiated, motionAllowed, useLingering } from '../../ui/motion';

export type DiagramMotion = 'enter' | 'glide' | undefined;

/** A drawing that arrived this recently and is now laid out for the first time is shown arriving. */
const ARRIVAL_WINDOW_MS = 5000;
/** The attribute outlives the move a little, so a transition that starts late still finishes under it. */
const HOLD_MS = DUR.move + 160;

type Subject = { id: string; origin: 'agent' | 'owner' };
type Shown = { laid: object | undefined; chosen: boolean };

function motionFor(before: Shown, playing: DiagramMotion, visual: Subject): DiagramMotion {
  if (!motionAllowed()) return undefined;
  // The owner's own edits from the keyboard (undo, delete) answer at once.
  if (visual.origin === 'owner' && keyboardInitiated()) return undefined;
  // One layout the owner was looking at gives way to another.
  if (before.laid && before.chosen) return 'glide';
  // First sight. The layout may be swapped once more as the stage is measured and a direction
  // picked for it; that is still the first sight, not a change, so nothing travels.
  return playing === 'enter' || arrivedWithin(visual.id, ARRIVAL_WINDOW_MS) ? 'enter' : undefined;
}

/**
 * `laid` is the layout being drawn (one object per layout and direction) and
 * `chosen` whether its direction has been picked for the measured stage.
 * Returns what to put in `data-motion` while that layout takes over from the
 * one before it; undefined the rest of the time, and on an ordinary first sight.
 */
export function useDiagramMotion(laid: object | undefined, chosen: boolean, visual: Subject): DiagramMotion {
  const [seen, setSeen] = useState<Shown>({ laid, chosen });
  const [motion, setMotion] = useState<{ kind: DiagramMotion; n: number }>({ kind: undefined, n: 0 });
  if (seen.laid !== laid || seen.chosen !== chosen) {
    setSeen({ laid, chosen });
    if (seen.laid !== laid) {
      const kind = laid ? motionFor(seen, motion.kind, visual) : undefined;
      if (kind || motion.kind) setMotion({ kind, n: motion.n + 1 });
    }
  }
  useEffect(() => {
    if (!motion.kind) return;
    const timer = setTimeout(() => setMotion((m) => ({ kind: undefined, n: m.n })), HOLD_MS);
    return () => clearTimeout(timer);
  }, [motion]);
  return motion.kind;
}

/**
 * Plates Claude's revision removed, kept for the length of their fade. They
 * cannot be picked, dragged or reached by keyboard or assistive tech.
 */
export function useLeavingNodes<T extends Node>(stations: readonly T[], byAgent: boolean): T[] {
  return useLingering(stations, byAgent, DUR.exit + 20).map((node) => ({
    ...node, className: 'is-leaving', selected: false, selectable: false, draggable: false, focusable: false,
    ariaLabel: undefined, domAttributes: { 'aria-hidden': true },
  }));
}

/** The fit that goes with a move: the view travels with the plates instead of cutting. */
export const FIT_GLIDE = { duration: DUR.move, interpolate: 'linear', ease: (t: number) => 1 - (1 - t) ** 4 } as const;

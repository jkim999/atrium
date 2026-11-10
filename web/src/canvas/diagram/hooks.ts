import { type NodeChange, useReactFlow, useStore } from '@xyflow/react';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DiagramSpec, Positions, Visual } from '@shared/schema';
import {
  type Box, type Direction, EDGE_LABEL_MIN_ZOOM, type Layouts, type Size, boundsOf, labelScale, fitViewport, matchDirection, overflowsFit, pickDirection,
  structureKey, wholeViewport,
} from './geometry';
import { FIT_GLIDE } from './diagram-motion';
import { layoutBoth } from './layout';

export const POSITION_SAVE_MS = 400;

type LayoutState = { status: 'loading' | 'ready' | 'error'; key: string | null; both: Layouts | null };
export type DiagramLayoutsResult = LayoutState & {
  /** True once the layouts belong to the spec being shown. */
  current: boolean;
  retry: () => void;
};

/** Both layouts of recent diagrams, so a resize or a revisit only re-picks a direction. */
const layoutCache = new Map<string, Layouts>();
const CACHE_SIZE = 24;

function remember(key: string, both: Layouts): void {
  layoutCache.delete(key);
  layoutCache.set(key, both);
  for (const oldest of layoutCache.keys()) {
    if (layoutCache.size <= CACHE_SIZE) break;
    layoutCache.delete(oldest);
  }
}

/**
 * Lays the diagram out in both directions whenever its shape changes; the last
 * layouts stay up while the next are computed. Cached per visual and shape.
 */
export function useDiagramLayouts(visualId: string, spec: DiagramSpec): DiagramLayoutsResult {
  const key = `${visualId}|${structureKey(spec)}`;
  const [state, setState] = useState<LayoutState>(() => {
    const cached = layoutCache.get(key);
    return cached ? { status: 'ready', key, both: cached } : { status: 'loading', key: null, both: null };
  });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(spec);
  latest.current = spec;

  useEffect(() => {
    let live = true;
    const cached = layoutCache.get(key);
    if (cached) {
      setState({ status: 'ready', key, both: cached });
      return;
    }
    setState((s) => ({ ...s, status: 'loading' }));
    layoutBoth(latest.current).then(
      (both) => {
        remember(key, both);
        if (live) setState({ status: 'ready', key, both });
      },
      (error: unknown) => {
        console.error('[canvas] diagram layout failed', error);
        if (live) setState((s) => ({ ...s, status: 'error' }));
      },
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, current: state.status === 'ready' && state.key === key, retry };
}

export function clearLayoutCacheForTests(): void {
  layoutCache.clear();
}

/** The stage's own size, measured from its element; zero while its tab is hidden. */
export function useStageSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

export const DIRECTION_SETTLE_MS = 120;

type DirectionOptions = {
  both: Layouts | null;
  /** The spec's direction: a preference, kept when the two layouts fit about equally. */
  preferred: Direction;
  size: Size;
  /** Stored plate positions; once there are any, the direction no longer switches. */
  positions: Positions | undefined;
  /** The owner is in the middle of something (dragging, editing, a popover open): hold still. */
  busy: boolean;
};

/**
 * Which way the diagram is drawn. Until the stage has a size it is the spec's
 * direction; then whichever layout fits the stage larger, re-picked when the
 * stage's size settles. It never flips under the owner's hands, and once the
 * owner has placed a plate it stays the way those positions were made.
 */
export function useDirection({ both, preferred, size, positions, busy }: DirectionOptions): { direction: Direction; chosen: boolean } {
  const [picked, setPicked] = useState<Direction | null>(null);
  const placed = positions !== undefined && Object.keys(positions).length > 0;
  useEffect(() => {
    if (!both) return;
    if (placed) {
      // Positions from an earlier visit tell which layout they belong to; ones made just now keep the current one.
      if (picked === null) setPicked(matchDirection(both, positions, preferred));
      return;
    }
    if (busy || size.width <= 0 || size.height <= 0) return;
    const next = pickDirection(both, size, preferred);
    if (next === picked) return;
    const timer = window.setTimeout(() => setPicked(next), picked === null ? 0 : DIRECTION_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [both, preferred, size.width, size.height, placed, busy, picked, positions]);
  // `chosen` is false until the stage has been measured and a direction picked for it.
  return { direction: picked ?? preferred, chosen: picked !== null };
}

type DragEdit = (spec: DiagramSpec, positions: Positions) => void;

/**
 * Positions of plates the owner is dragging. They are held here while the
 * drag runs and saved (with the position of every other plate as it stands)
 * shortly after it stops.
 */
export type Measured = Record<string, { width: number; height: number }>;

/** React Flow reports each node's measured size once; the nodes we rebuild must keep carrying it. */
function measuredFrom(changes: NodeChange[]): Measured {
  return Object.fromEntries(changes.flatMap((c) => {
    // A node measured while its tab is hidden reports no size; that is not a measurement.
    if (c.type !== 'dimensions' || !c.dimensions) return [];
    const { width, height } = c.dimensions;
    return width > 0 && height > 0 ? [[c.id, { width, height }] as const] : [];
  }));
}

export function useDraggedPositions(
  visual: Extract<Visual, { kind: 'diagram' }>, onEdit: DragEdit, shown: RefObject<readonly Box[]>,
) {
  const [drag, setDrag] = useState<Positions>({});
  const [measured, setMeasured] = useState<Measured>({});
  const latest = useRef({ visual, onEdit, drag });
  latest.current = { visual, onEdit, drag };
  const timer = useRef<number | null>(null);

  const flush = useCallback(() => {
    timer.current = null;
    const { visual: v, onEdit: edit, drag: moved } = latest.current;
    if (Object.keys(moved).length === 0) return;
    // Every plate is pinned where it stands, not only the moved one: the picture the owner arranged
    // is then the same whichever way the graph is later laid out.
    const ids = new Set(v.spec.nodes.map((n) => n.id));
    const standing = Object.fromEntries(shown.current.map((b) => [b.id, { x: b.x, y: b.y }]));
    const all = { ...standing, ...v.positions, ...moved };
    edit(v.spec, Object.fromEntries(Object.entries(all).filter(([id]) => ids.has(id))));
    setDrag({});
  }, []);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const moved = changes.flatMap((c) => (c.type === 'position' && c.position ? [[c.id, c.position] as const] : []));
    if (moved.length > 0) setDrag((d) => ({ ...d, ...Object.fromEntries(moved) }));
    const sized = measuredFrom(changes);
    if (Object.keys(sized).length > 0) setMeasured((m) => ({ ...m, ...sized }));
  }, []);

  const onNodeDragStop = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, POSITION_SAVE_MS);
  }, [flush]);

  // Leaving the diagram with a save still pending sends it rather than losing the move.
  useEffect(() => () => {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    flush();
  }, [flush]);

  return { drag, measured, onNodesChange, onNodeDragStop };
}

export const RESIZE_FIT_MS = 100;

type FitState = { done: boolean; revision: number | null; size: string; drawn: string; ownerMoved: boolean };

/**
 * Keeps the diagram in view. It fits when the stage first has a size (a stage
 * drawn in a hidden tab has none, and is never fitted against), when Claude
 * redraws the diagram, and when the stage is resized, unless the owner has
 * panned or zoomed since the last fit. `top` is a strip kept clear at the top
 * (the edit toolbar); a change of `drawn` (the direction) always re-fits.
 * `fit()` always fits (the Fit button); `overflows` says a readable fit cannot
 * show everything, and `fitWhole()` shows all of it regardless;
 * `ownerMoved()` records a manual pan or zoom. `moving` says the plates are
 * gliding to a new layout just now, so the fit glides with them.
 */
export function useFit(ready: boolean, visual: Visual, boxes: readonly Box[], top = 0, drawn = '', moving = false) {
  const flow = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const state = useRef<FitState>({ done: false, revision: null, size: '', drawn: '', ownerMoved: false });
  const latest = useRef({ boxes, width, height, top, moving });
  latest.current = { boxes, width, height, top, moving };
  const agentRevision = visual.origin === 'agent' ? visual.revision : null;

  const fit = useCallback(() => {
    const now = latest.current;
    const viewport = fitViewport(boundsOf(now.boxes), now, now.top);
    if (!viewport) return;
    // While the plates are gliding to a new layout the view travels with them; any other fit cuts.
    const travel = state.current.done && now.moving;
    state.current = { ...state.current, done: true, size: `${now.width}x${now.height}+${now.top}`, ownerMoved: false };
    void flow.setViewport(viewport, travel ? FIT_GLIDE : undefined);
  }, [flow]);

  useEffect(() => {
    if (!ready || width <= 0 || height <= 0) return;
    const was = state.current;
    const redrawn = agentRevision !== null && agentRevision !== was.revision;
    const resized = was.size !== `${width}x${height}+${top}`;
    const turned = was.drawn !== drawn; // the graph is now drawn the other way: the old view shows nothing useful
    if (was.done && !redrawn && !turned && !(resized && !was.ownerMoved)) return;
    const run = () => {
      state.current = { ...state.current, revision: agentRevision ?? state.current.revision, drawn };
      fit();
    };
    // A resize arrives as a stream of sizes; wait for it to settle. First sight and a redraw fit at once.
    const timer = window.setTimeout(run, was.done && !redrawn && !turned ? RESIZE_FIT_MS : 0);
    return () => window.clearTimeout(timer);
  }, [ready, width, height, top, drawn, agentRevision, fit]);

  const ownerMoved = useCallback(() => {
    state.current = { ...state.current, ownerMoved: true };
  }, []);
  /** All of it at once, smaller than is comfortable to read: the owner asked to see the whole shape. */
  const fitWhole = useCallback(() => {
    const now = latest.current;
    const viewport = wholeViewport(boundsOf(now.boxes), now, now.top);
    if (!viewport) return;
    state.current = { ...state.current, ownerMoved: true }; // their choice of view: a resize must not undo it
    void flow.setViewport(viewport);
  }, [flow]);
  // A readable fit starts such a diagram at its top-left corner; say that there is more.
  const overflows = useMemo(() => overflowsFit(boundsOf(boxes), { width, height }, top), [boxes, width, height, top]);
  return { fit, ownerMoved, fitWhole, overflows };
}

/**
 * Keeps type legible when the view is zoomed out, without re-rendering the
 * diagram on every zoom step: it writes the label scale and a "far" mark
 * straight onto the stage element, and the stylesheet does the rest.
 */
export function useZoomLegibility(ref: RefObject<HTMLElement | null>): void {
  const zoom = useStore((s) => Math.round(s.transform[2] * 100) / 100);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.setProperty('--label-scale', String(labelScale(zoom)));
    element.toggleAttribute('data-far', zoom < EDGE_LABEL_MIN_ZOOM);
  });
}

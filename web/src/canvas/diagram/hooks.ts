import { type NodeChange, useReactFlow, useStore } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiagramSpec, Positions, Visual } from '@shared/schema';
import { type Box, type Route, boundsOf, fitViewport, topologyKey } from './geometry';
import { layoutDiagram } from './layout';

export const POSITION_SAVE_MS = 400;

type LayoutState = { status: 'loading' | 'ready' | 'error'; key: string | null; boxes: Box[]; routes: Route[] };
export type DiagramLayoutResult = LayoutState & {
  /** True once the boxes belong to the spec being shown. */
  current: boolean;
  retry: () => void;
};

/** Lays the diagram out whenever its shape changes; the last layout stays up while the next is computed. */
export function useDiagramLayout(spec: DiagramSpec, positions: Positions | undefined): DiagramLayoutResult {
  const key = topologyKey(spec);
  const [state, setState] = useState<LayoutState>({ status: 'loading', key: null, boxes: [], routes: [] });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ spec, positions });
  latest.current = { spec, positions };

  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, status: 'loading' }));
    layoutDiagram(latest.current.spec, latest.current.positions).then(
      (layout) => {
        if (live) setState({ status: 'ready', key, boxes: layout.nodes, routes: layout.edges ?? [] });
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

type DragEdit = (spec: DiagramSpec, positions: Positions) => void;

/**
 * Positions of plates the owner is dragging. They are held here while the
 * drag runs and saved (with the stored positions of every other plate)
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

export function useDraggedPositions(visual: Extract<Visual, { kind: 'diagram' }>, onEdit: DragEdit) {
  const [drag, setDrag] = useState<Positions>({});
  const [measured, setMeasured] = useState<Measured>({});
  const latest = useRef({ visual, onEdit, drag });
  latest.current = { visual, onEdit, drag };
  const timer = useRef<number | null>(null);

  const flush = useCallback(() => {
    timer.current = null;
    const { visual: v, onEdit: edit, drag: moved } = latest.current;
    if (Object.keys(moved).length === 0) return;
    const ids = new Set(v.spec.nodes.map((n) => n.id));
    const all = { ...v.positions, ...moved };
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

type FitState = { done: boolean; revision: number | null; size: string; ownerMoved: boolean };

/**
 * Keeps the diagram in view. It fits when the stage first has a size (a stage
 * drawn in a hidden tab has none, and is never fitted against), when Claude
 * redraws the diagram, and when the stage is resized, unless the owner has
 * panned or zoomed since the last fit. `top` is a strip kept clear at the top
 * (the edit toolbar). `fit()` always fits (the Fit button);
 * `ownerMoved()` records a manual pan or zoom.
 */
export function useFit(ready: boolean, visual: Visual, boxes: readonly Box[], top = 0) {
  const flow = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const state = useRef<FitState>({ done: false, revision: null, size: '', ownerMoved: false });
  const latest = useRef({ boxes, width, height, top });
  latest.current = { boxes, width, height, top };
  const agentRevision = visual.origin === 'agent' ? visual.revision : null;

  const fit = useCallback(() => {
    const now = latest.current;
    const viewport = fitViewport(boundsOf(now.boxes), now, now.top);
    if (!viewport) return;
    state.current = { ...state.current, done: true, size: `${now.width}x${now.height}+${now.top}`, ownerMoved: false };
    void flow.setViewport(viewport);
  }, [flow]);

  useEffect(() => {
    if (!ready || width <= 0 || height <= 0) return;
    const was = state.current;
    const redrawn = agentRevision !== null && agentRevision !== was.revision;
    const resized = was.size !== `${width}x${height}+${top}`;
    if (was.done && !redrawn && !(resized && !was.ownerMoved)) return;
    const run = () => {
      state.current = { ...state.current, revision: agentRevision ?? state.current.revision };
      fit();
    };
    // A resize arrives as a stream of sizes; wait for it to settle. First sight and a redraw fit at once.
    const timer = window.setTimeout(run, was.done && !redrawn ? RESIZE_FIT_MS : 0);
    return () => window.clearTimeout(timer);
  }, [ready, width, height, top, agentRevision, fit]);

  const ownerMoved = useCallback(() => {
    state.current = { ...state.current, ownerMoved: true };
  }, []);
  return { fit, ownerMoved };
}

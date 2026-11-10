import { type NodeChange, useReactFlow, useStore } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiagramSpec, Positions, Visual } from '@shared/schema';
import { type Box, FIT_OPTIONS, type Route, topologyKey } from './geometry';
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
  return Object.fromEntries(changes.flatMap((c) => (c.type === 'dimensions' && c.dimensions ? [[c.id, c.dimensions] as const] : [])));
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

/**
 * Fits the diagram to the stage when it first appears and whenever Claude redraws it. A stage
 * drawn while hidden (the Canvas tab not on screen) has no size, so fitting waits until it has one.
 */
export function useFitOnUpdate(ready: boolean, visual: Visual): void {
  const flow = useReactFlow();
  const fitted = useRef<number | null>(null);
  const sized = useStore((s) => s.width > 0 && s.height > 0);
  const agentRevision = visual.origin === 'agent' ? visual.revision : null;
  useEffect(() => {
    if (!ready || !sized) return;
    const first = fitted.current === null;
    if (!first && (agentRevision === null || agentRevision === fitted.current)) return;
    const frame = requestAnimationFrame(() => {
      fitted.current = agentRevision ?? -1;
      void flow.fitView(FIT_OPTIONS);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, sized, agentRevision, flow]);
}

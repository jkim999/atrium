import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { diffSpec } from '@shared/canvas-diff';
import type { CanvasTarget, DiagramSpec, NodeKind, Positions, Visual } from '@shared/schema';
import { type EditResult, addNode, connect, deleteEdge, deleteNode, newNodeId, setEdgeLabel, setKind } from './edits';
import { type Box, NODE_H, NODE_W, type Point } from './geometry';

const UNDO_DEPTH = 50;
const NUDGE = 24;

type Snapshot = { spec: DiagramSpec; positions: Positions };
type Options = {
  visual: Extract<Visual, { kind: 'diagram' }>;
  /** Edit mode: structural edits are offered and clicks pick instead of asking. */
  editing: boolean;
  /** Where every plate is drawn now. */
  boxes: readonly Box[];
  onEdit: (spec: DiagramSpec, positions?: Positions) => void;
  /** Flow coordinates of the middle of the stage, for a new node. */
  centre: () => Point;
  startRename: (id: string) => void;
};

const pinned = (boxes: readonly Box[]): Positions => Object.fromEntries(boxes.map((b) => [b.id, { x: b.x, y: b.y }]));

/** A free spot for a new plate at or near `at`. */
function freeSpot(at: Point, boxes: readonly Box[]): Point {
  let spot = { x: Math.round(at.x - NODE_W / 2), y: Math.round(at.y - NODE_H / 2) };
  const taken = (p: Point): boolean => boxes.some((b) => Math.abs(b.x - p.x) < NODE_W && Math.abs(b.y - p.y) < NODE_H);
  for (let i = 0; i < 40 && taken(spot); i++) spot = { x: spot.x + NUDGE, y: spot.y + NUDGE };
  return spot;
}

/**
 * The undo stack: the spec (and plate positions) before each edit. It empties
 * when there is nothing unsent (after Send or Discard) and when Claude's
 * version of the diagram changes, because those edits can no longer be taken back.
 */
function useUndo(visual: Options['visual']) {
  const [stack, setStack] = useState<Snapshot[]>([]);
  const unsent = useMemo(() => diffSpec('diagram', visual.agentSpec, visual.spec).length, [visual.agentSpec, visual.spec]);
  const agentKey = useMemo(() => JSON.stringify(visual.agentSpec), [visual.agentSpec]);
  useEffect(() => {
    if (unsent === 0) setStack([]);
  }, [unsent]);
  useEffect(() => setStack([]), [agentKey]);
  const push = useCallback((snapshot: Snapshot) => setStack((s) => [...s, snapshot].slice(-UNDO_DEPTH)), []);
  const pop = useCallback((): Snapshot | undefined => {
    const last = stack.at(-1);
    if (last) setStack(stack.slice(0, -1));
    return last;
  }, [stack]);
  return { depth: stack.length, push, pop };
}

type ActionContext = {
  spec: DiagramSpec;
  boxes: readonly Box[];
  picked: CanvasTarget | null;
  labelling: string | null;
  commit: (next: DiagramSpec, positions?: Positions) => void;
  refuse: (message: string) => void;
  setPicked: (target: CanvasTarget | null) => void;
  setLabelling: (edgeId: string | null) => void;
  centre: () => Point;
  startRename: (id: string) => void;
};

/**
 * The structural edits. Each one that changes the diagram's shape pins every
 * plate where it stands, so adding or removing something does not reflow the rest.
 */
function actionsFor(ctx: ActionContext) {
  const { spec, boxes, picked, commit } = ctx;
  const apply = (result: EditResult, positions: Positions): boolean => {
    if (result.refused !== undefined) ctx.refuse(result.refused);
    else commit(result.spec, positions);
    return result.refused === undefined;
  };
  return {
    add: () => {
      const id = newNodeId(spec);
      if (!apply(addNode(spec, id), { ...pinned(boxes), [id]: freeSpot(ctx.centre(), boxes) })) return;
      ctx.setPicked({ kind: 'node', id });
      ctx.startRename(id);
    },
    join: (from: string, to: string) => {
      if (apply(connect(spec, from, to), pinned(boxes))) ctx.setLabelling(`${from}->${to}`);
    },
    remove: () => {
      if (!picked?.id) return;
      const next = picked.kind === 'node' ? deleteNode(spec, picked.id) : deleteEdge(spec, picked.id);
      commit(next, pinned(boxes.filter((b) => picked.kind !== 'node' || b.id !== picked.id)));
      ctx.setPicked(null);
      ctx.setLabelling(null);
    },
    changeKind: (kind: NodeKind) => {
      if (picked?.kind === 'node' && picked.id) commit(setKind(spec, picked.id, kind));
    },
    /** Answers the label prompt that follows a new connection; null or empty leaves the edge unlabelled. */
    label: (text: string | null) => {
      if (ctx.labelling && text) commit(setEdgeLabel(spec, ctx.labelling, text));
      ctx.setLabelling(null);
    },
  };
}

/** Edit mode for a diagram: what is picked, the edits on it, undo, and the line shown when an edit is refused. */
export function useEditing({ visual, editing, boxes, onEdit, centre, startRename }: Options) {
  const { spec } = visual;
  const [picked, setPicked] = useState<CanvasTarget | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [labelling, setLabelling] = useState<string | null>(null);
  const undoStack = useUndo(visual);
  const latest = useRef({ spec, boxes });
  latest.current = { spec, boxes };

  useEffect(() => {
    if (editing) return;
    setPicked(null);
    setMessage(null);
    setLabelling(null);
  }, [editing]);

  /** Applies an edit, remembering what it replaced. `positions` pins plates where they are. */
  const commit = useCallback((next: DiagramSpec, positions?: Positions) => {
    const now = latest.current;
    undoStack.push({ spec: now.spec, positions: pinned(now.boxes) });
    setMessage(null);
    onEdit(next, positions);
  }, [onEdit, undoStack]);

  const undo = () => {
    const last = undoStack.pop();
    if (!last) return;
    setMessage(null);
    setLabelling(null);
    setPicked(null);
    onEdit(last.spec, last.positions);
  };
  const actions = actionsFor({
    spec, boxes, picked, labelling, commit, refuse: setMessage, setPicked, setLabelling, centre, startRename,
  });
  return {
    ...actions, picked: editing ? picked : null, pick: setPicked, message, labelling,
    canUndo: undoStack.depth > 0, commit, undo,
  };
}
export type Editing = ReturnType<typeof useEditing>;

const isField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Edit-mode keys: Backspace or Delete removes what is picked, ⌘Z / Ctrl+Z
 * undoes the last edit. They act when focus is on the diagram or nowhere in
 * particular, never while a field is being typed in.
 */
export function useEditKeys(rootRef: RefObject<HTMLElement | null>, editing: boolean, edit: Editing): void {
  const latest = useRef(edit);
  latest.current = edit;
  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const onStage = target === document.body || (target instanceof Node && rootRef.current?.contains(target) === true);
      if (!onStage || isField(target)) return;
      const undo = event.key.toLowerCase() === 'z' && (event.metaKey || event.ctrlKey) && !event.shiftKey;
      const remove = (event.key === 'Backspace' || event.key === 'Delete') && latest.current.picked !== null;
      if (!undo && !remove) return;
      event.preventDefault();
      if (undo) latest.current.undo();
      else latest.current.remove();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editing, rootRef]);
}

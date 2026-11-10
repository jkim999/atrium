import {
  Background, BackgroundVariant, type Connection, ConnectionLineType, type Edge, type Node, type NodeChange,
  ReactFlow, ReactFlowProvider, useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { type ReactNode, type RefObject, useCallback, useMemo, useRef, useState } from 'react';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Skeleton';
import type { RendererProps } from '../Stage';
import { diagramAsk } from './ask';
import { DiagramControls } from './DiagramControls';
import { setLabel } from './edits';
import { EditToolbar } from './EditToolbar';
import { orthEdges, regionNodes, stationNodes } from './elements';
import { NODE_H, NODE_W, type Point, boxesFor, groupBoxes } from './geometry';
import { GroupNode } from './GroupNode';
import { useDiagramLayout, useDraggedPositions, useFit } from './hooks';
import { OrthEdge } from './OrthEdge';
import { routesFor } from './routes';
import { StationNode } from './StationNode';
import { type Editing, useEditKeys, useEditing } from './useEditing';
import './diagram.css';

const nodeTypes = { station: StationNode, region: GroupNode };
const edgeTypes = { orth: OrthEdge };
/** Height kept clear at the top of the stage for the edit toolbar and its message line. */
const TOOLBAR_ROOM = 72;

function StageSkeleton() {
  return (
    <div className="diagram__skeleton" aria-busy="true" aria-label="Laying out the diagram">
      {[0, 1, 2].map((i) => <Skeleton key={i} width={NODE_W} height={NODE_H} />)}
    </div>
  );
}

type FlowStageProps = {
  title: string;
  readOnly: boolean;
  nodes: Node[];
  edges: Edge[];
  ask: ReturnType<typeof diagramAsk>;
  closeAsk: () => void;
  onNodesChange: (changes: NodeChange[]) => void;
  onNodeDragStop: () => void;
  /** Fit the diagram to the stage, and note that the owner moved the view by hand. */
  view: { fit: () => void; ownerMoved: () => void };
  /** Edit mode, when it is on. */
  edit: Editing | null;
  setConnecting: (connecting: boolean) => void;
  children?: ReactNode;
};

function FlowStage(props: FlowStageProps) {
  const { title, readOnly, nodes, edges, ask, closeAsk, view, edit, setConnecting } = props;
  const onConnect = (c: Connection) => {
    if (c.source && c.target) edit?.join(c.source, c.target);
  };
  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      aria-label={`Diagram: ${title}`}
      minZoom={0.25} maxZoom={2}
      nodesDraggable={!readOnly} nodesConnectable={edit !== null} nodesFocusable edgesFocusable
      connectionLineType={ConnectionLineType.SmoothStep} connectionRadius={28}
      zoomOnDoubleClick={false} panOnScroll selectionOnDrag={false}
      deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null}
      proOptions={{ hideAttribution: true }}
      onNodesChange={props.onNodesChange}
      onNodeDragStart={closeAsk}
      onNodeDragStop={props.onNodeDragStop}
      onConnect={onConnect}
      onConnectStart={() => setConnecting(true)}
      onConnectEnd={() => setConnecting(false)}
      onPaneClick={() => edit?.pick(null)}
      onMoveStart={(event) => {
        if (!event) return; // a fit, not the owner
        closeAsk(); // the popover's anchor has moved
        view.ownerMoved();
      }}
      onNodeClick={(event, node) => {
        const wrapper = (event.target as Element).closest('.react-flow__node');
        if (node.type === 'station' && wrapper) ask.askNode(node.id, wrapper);
      }}
      onNodeDoubleClick={(_event, node) => {
        if (node.type === 'station') ask.startRename(node.id);
      }}
      onEdgeClick={(event, edge) => ask.askEdge(edge.id, { left: event.clientX, top: event.clientY, width: 0, height: 0 })}
    >
      <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color="var(--rule)" />
      <DiagramControls onFit={view.fit} onZoom={view.ownerMoved} />
      {props.children}
    </ReactFlow>
  );
}

/** Flow coordinates of the middle of the stage: where a new node is put. */
function useStageCentre(rootRef: RefObject<HTMLDivElement | null>): () => Point {
  const flow = useReactFlow();
  return useCallback(() => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return flow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }, [flow, rootRef]);
}

/** Where everything is: the layout, the plates as drawn (stored and dragged positions applied), and each edge's line. */
function useGeometry(visual: RendererProps<'diagram'>['visual'], onEdit: RendererProps<'diagram'>['onEdit']) {
  const { spec } = visual;
  const layout = useDiagramLayout(spec, visual.positions);
  const { drag, measured, onNodesChange, onNodeDragStop } = useDraggedPositions(visual, onEdit);
  const boxes = useMemo(
    () => boxesFor(spec, layout.boxes, { ...visual.positions, ...drag }),
    [spec, layout.boxes, visual.positions, drag],
  );
  const routes = useMemo(
    () => routesFor(spec, layout.current ? layout.routes : [], layout.boxes, boxes),
    [spec, layout.current, layout.routes, layout.boxes, boxes],
  );
  const extent = useMemo(() => [...boxes, ...groupBoxes(spec, boxes)], [spec, boxes]);
  return { layout, boxes, routes, extent, measured, onNodesChange, onNodeDragStop };
}

function Flow({ visual, readOnly, editing = false, marks, selected, onAsk, closeAsk, onEdit }: RendererProps<'diagram'>) {
  const { spec } = visual;
  const rootRef = useRef<HTMLDivElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const { layout, boxes, routes, extent, measured, onNodesChange, onNodeDragStop } = useGeometry(visual, onEdit);
  const edit = useEditing({ visual, editing, boxes, onEdit, centre: useStageCentre(rootRef), startRename: setRenamingId });
  useEditKeys(rootRef, editing, edit);

  /* Ends a rename: commits the new label (null means cancelled) and returns focus to the plate. */
  const onRename = (id: string, label: string | null) => {
    setRenamingId(null);
    if (label !== null) edit.commit(setLabel(spec, id, label));
    rootRef.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus();
  };
  const shownAs = editing ? edit.picked : selected;
  const nodes: Node[] = [
    ...regionNodes(spec, boxes),
    ...stationNodes({ spec, boxes, marks, selected: shownAs, renamingId, connectable: editing, onRename }),
  ].map((node: Node) => (measured[node.id] ? { ...node, measured: measured[node.id] } : node));
  const edges: Edge[] = orthEdges(spec, marks, shownAs, routes);
  const view = useFit(layout.current, visual, extent, editing ? TOOLBAR_ROOM : 0);
  const ask = diagramAsk({ spec, readOnly, onAsk, closeAsk, setRenamingId, pick: editing ? edit.pick : undefined });

  const state = stageState(spec.nodes.length, boxes.length, layout.status, editing);
  if (state === 'empty') return <p className="diagram__message">This diagram has no nodes yet.</p>;
  if (state === 'failed') {
    return (
      <div className="diagram__message" role="alert">
        <p>The diagram couldn't be laid out.</p>
        <Button size="sm" onClick={layout.retry}>Try again</Button>
      </div>
    );
  }
  if (state === 'loading') return <StageSkeleton />;
  return (
    <div
      ref={rootRef} className="diagram" data-readonly={readOnly || undefined}
      data-editing={editing || undefined} data-connecting={connecting || undefined} onKeyDown={ask.onKeyDown}
    >
      <FlowStage
        title={visual.title} readOnly={readOnly} nodes={nodes} edges={edges} ask={ask} closeAsk={closeAsk}
        onNodesChange={onNodesChange} onNodeDragStop={onNodeDragStop} view={view}
        edit={editing ? edit : null} setConnecting={setConnecting}
      >
        {editing && <EditToolbar spec={spec} editing={edit} />}
      </FlowStage>
    </div>
  );
}

/** What the stage shows before there is a picture: an empty diagram can still be drawn on in edit mode. */
function stageState(nodes: number, placed: number, status: string, editing: boolean): 'empty' | 'failed' | 'loading' | 'ready' {
  if (nodes === 0) return editing ? 'ready' : 'empty';
  if (placed > 0) return 'ready';
  return status === 'error' ? 'failed' : 'loading';
}

/** The diagram renderer: plates and orthogonal lines on a pannable, zoomable stage. */
export function DiagramView(props: RendererProps<'diagram'>) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}

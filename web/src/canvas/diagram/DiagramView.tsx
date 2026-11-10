import {
  Background, BackgroundVariant, type Edge, type Node, type NodeChange, ReactFlow, ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { type RefObject, useCallback, useMemo, useRef, useState } from 'react';
import type { CanvasTarget, DiagramSpec } from '@shared/schema';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Skeleton';
import { type ChangeMarks, markFor } from '../change';
import { NODE_KIND } from '../kinds';
import { type RendererProps, isSelected } from '../Stage';
import { EDGE_KIND_LABEL, diagramAsk } from './ask';
import { DiagramControls } from './DiagramControls';
import { type Box, NODE_H, NODE_W, type Route, groupBoxes, withPositions } from './geometry';
import { GroupNode, type RegionNodeType } from './GroupNode';
import { useDiagramLayout, useDraggedPositions, useFit } from './hooks';
import { OrthEdge, type OrthEdgeType } from './OrthEdge';
import { routesFor } from './routes';
import { StationNode, type StationNodeType } from './StationNode';
import './diagram.css';

const nodeTypes = { station: StationNode, region: GroupNode };
const edgeTypes = { orth: OrthEdge };
const REGION_PREFIX = 'region:';

type StationOptions = {
  spec: DiagramSpec;
  boxes: readonly Box[];
  marks: ChangeMarks;
  selected: CanvasTarget | null;
  renamingId: string | null;
  onRename: (id: string, label: string | null) => void;
};

function stationNodes({ spec, boxes, marks, selected, renamingId, onRename }: StationOptions): StationNodeType[] {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  return spec.nodes.flatMap((node) => {
    const box = byId.get(node.id);
    if (!box) return []; // not laid out yet
    return [{
      id: node.id, type: 'station' as const, position: { x: box.x, y: box.y }, width: NODE_W, height: NODE_H,
      selected: isSelected(selected, 'node', node.id),
      ariaLabel: `${NODE_KIND[node.kind].label}: ${node.label}`,
      data: {
        node, change: markFor(marks, node.id), horizontal: spec.direction !== 'TB',
        renaming: renamingId === node.id, onRename: (label: string | null) => onRename(node.id, label),
      },
    }];
  });
}

function regionNodes(spec: DiagramSpec, boxes: readonly Box[]): RegionNodeType[] {
  const labels = new Map(spec.groups.map((g) => [g.id, g.label]));
  return groupBoxes(spec, boxes).map((box) => ({
    id: `${REGION_PREFIX}${box.id}`, type: 'region' as const, position: { x: box.x, y: box.y },
    width: box.width, height: box.height, zIndex: -1,
    selectable: false, draggable: false, focusable: false,
    data: { label: labels.get(box.id) ?? box.id },
  }));
}

function orthEdges(
  spec: DiagramSpec, marks: ChangeMarks, selected: CanvasTarget | null, routes: ReadonlyMap<string, Route>,
): OrthEdgeType[] {
  const labels = new Map(spec.nodes.map((n) => [n.id, n.label]));
  const selectedNode = selected?.kind === 'node' ? selected.id : undefined;
  return spec.edges.map((edge) => ({
    id: edge.id, type: 'orth' as const, source: edge.from, target: edge.to,
    selected: isSelected(selected, 'edge', edge.id),
    ariaLabel: `${EDGE_KIND_LABEL[edge.kind]}: ${labels.get(edge.from) ?? edge.from} to ${labels.get(edge.to) ?? edge.to}`,
    data: {
      kind: edge.kind, label: edge.label, change: markFor(marks, edge.id), route: routes.get(edge.id),
      active: selectedNode !== undefined && (edge.from === selectedNode || edge.to === selectedNode),
    },
  }));
}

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
};

function FlowStage({ title, readOnly, nodes, edges, ask, closeAsk, onNodesChange, onNodeDragStop, view }: FlowStageProps) {
  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      aria-label={`Diagram: ${title}`}
      minZoom={0.25} maxZoom={2}
      nodesDraggable={!readOnly} nodesConnectable={false} nodesFocusable edgesFocusable
      zoomOnDoubleClick={false} panOnScroll selectionOnDrag={false}
      deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null}
      proOptions={{ hideAttribution: true }}
      onNodesChange={onNodesChange}
      onNodeDragStart={closeAsk}
      onNodeDragStop={onNodeDragStop}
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
    </ReactFlow>
  );
}

/** Ends a rename: commits the new label as an edit (null means cancelled) and returns focus to the plate. */
function useRename(
  rootRef: RefObject<HTMLDivElement | null>, spec: DiagramSpec,
  onEdit: (next: DiagramSpec) => void, setRenamingId: (id: string | null) => void,
) {
  const specRef = useRef(spec);
  specRef.current = spec;
  return useCallback((id: string, label: string | null) => {
    setRenamingId(null);
    const current = specRef.current;
    if (label !== null) onEdit({ ...current, nodes: current.nodes.map((n) => (n.id === id ? { ...n, label } : n)) });
    rootRef.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus();
  }, [rootRef, onEdit, setRenamingId]);
}

function Flow({ visual, readOnly, marks, selected, onAsk, closeAsk, onEdit }: RendererProps<'diagram'>) {
  const { spec } = visual;
  const rootRef = useRef<HTMLDivElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const layout = useDiagramLayout(spec, visual.positions);
  const { drag, measured, onNodesChange, onNodeDragStop } = useDraggedPositions(visual, onEdit);
  const onRename = useRename(rootRef, spec, onEdit, setRenamingId);

  const boxes = useMemo(
    () => withPositions(withPositions(layout.boxes, visual.positions), drag),
    [layout.boxes, visual.positions, drag],
  );
  const nodes = useMemo<Node[]>(
    () => [...regionNodes(spec, boxes), ...stationNodes({ spec, boxes, marks, selected, renamingId, onRename })]
      .map((node: Node) => (measured[node.id] ? { ...node, measured: measured[node.id] } : node)),
    [spec, boxes, marks, selected, renamingId, onRename, measured],
  );
  const edges = useMemo<Edge[]>(
    () => orthEdges(spec, marks, selected, routesFor(spec, layout.current ? layout.routes : [], layout.boxes, boxes)),
    [spec, marks, selected, layout.current, layout.routes, layout.boxes, boxes],
  );
  const extent = useMemo(() => [...boxes, ...groupBoxes(spec, boxes)], [spec, boxes]);
  const view = useFit(layout.current, visual, extent);
  const ask = diagramAsk({ spec, readOnly, onAsk, closeAsk, setRenamingId });

  if (spec.nodes.length === 0) return <p className="diagram__message">This diagram has no nodes yet.</p>;
  if (layout.status === 'error' && layout.boxes.length === 0) {
    return (
      <div className="diagram__message" role="alert">
        <p>The diagram couldn't be laid out.</p>
        <Button size="sm" onClick={layout.retry}>Try again</Button>
      </div>
    );
  }
  if (layout.boxes.length === 0) return <StageSkeleton />;
  return (
    <div ref={rootRef} className="diagram" data-readonly={readOnly || undefined} onKeyDown={ask.onKeyDown}>
      <FlowStage
        title={visual.title} readOnly={readOnly} nodes={nodes} edges={edges} ask={ask} closeAsk={closeAsk}
        onNodesChange={onNodesChange} onNodeDragStop={onNodeDragStop} view={view}
      />
    </div>
  );
}

/** The diagram renderer: plates and orthogonal lines on a pannable, zoomable stage. */
export function DiagramView(props: RendererProps<'diagram'>) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}

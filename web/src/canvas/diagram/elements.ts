import type { CanvasTarget, DiagramSpec } from '@shared/schema';
import { type ChangeMarks, markFor } from '../change';
import { NODE_KIND } from '../kinds';
import { EDGE_KIND_LABEL } from './ask';
import { type Box, NODE_H, NODE_W, type Route, groupBoxes } from './geometry';
import type { RegionNodeType } from './GroupNode';
import type { OrthEdgeType } from './OrthEdge';
import type { StationNodeType } from './StationNode';

/** The diagram's spec turned into React Flow nodes and edges. */
const REGION_PREFIX = 'region:';
const isSelected = (selected: CanvasTarget | null, kind: CanvasTarget['kind'], id: string): boolean =>
  selected?.kind === kind && selected.id === id;

export type StationOptions = {
  spec: DiagramSpec;
  boxes: readonly Box[];
  marks: ChangeMarks;
  selected: CanvasTarget | null;
  renamingId: string | null;
  /** Edit mode: plates show the handle a connection is dragged from. */
  connectable: boolean;
  /** Drawn left to right (else top to bottom): which sides lines leave and enter a plate. */
  horizontal: boolean;
  onRename: (id: string, label: string | null) => void;
};

export function stationNodes({ spec, boxes, marks, selected, renamingId, connectable, horizontal, onRename }: StationOptions): StationNodeType[] {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  return spec.nodes.flatMap((node) => {
    const box = byId.get(node.id);
    if (!box) return []; // not laid out yet
    return [{
      id: node.id, type: 'station' as const, position: { x: box.x, y: box.y }, width: NODE_W, height: NODE_H,
      selected: isSelected(selected, 'node', node.id),
      ariaLabel: `${NODE_KIND[node.kind].label}: ${node.label}`,
      data: {
        node, change: markFor(marks, node.id), horizontal, connectable,
        renaming: renamingId === node.id, onRename: (label: string | null) => onRename(node.id, label),
      },
    }];
  });
}

export function regionNodes(spec: DiagramSpec, boxes: readonly Box[]): RegionNodeType[] {
  const labels = new Map(spec.groups.map((g) => [g.id, g.label]));
  return groupBoxes(spec, boxes).map((box) => ({
    id: `${REGION_PREFIX}${box.id}`, type: 'region' as const, position: { x: box.x, y: box.y },
    width: box.width, height: box.height, zIndex: -1,
    selectable: false, draggable: false, focusable: false,
    data: { label: labels.get(box.id) ?? box.id },
  }));
}

export function orthEdges(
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

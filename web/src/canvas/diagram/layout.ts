import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api';
import type { DiagramSpec, Positions } from '@shared/schema';
import {
  type Box, type DiagramLayout, GROUP_PAD, type Route, NODE_H, NODE_W, SPACING_LAYER, SPACING_NODE, groupBoxes, withPositions,
} from './geometry';

const ROOT = '__root__';
const groupElkId = (id: string): string => `__group__${id}`;

/** Rough width of an edge label in the mono face at the label size, so ELK leaves room for it on the line. */
const labelWidth = (text: string): number => Math.min(text.length, 28) * 7 + 12;

function elkGraph(spec: DiagramSpec): ElkNode {
  // Spacing is not inherited by nested graphs, so every level carries the same options.
  const spacing = {
    'elk.spacing.nodeNode': String(SPACING_NODE),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(SPACING_LAYER),
    'elk.layered.spacing.edgeNodeBetweenLayers': '16',
    'elk.spacing.edgeNode': '24',
    'elk.spacing.edgeEdge': '16',
    'elk.layered.spacing.edgeEdgeBetweenLayers': '16',
  };
  const leaf = (id: string): ElkNode => ({ id, width: NODE_W, height: NODE_H });
  const groupIds = new Set(spec.groups.map((g) => g.id));
  const grouped = (groupId: string): ElkNode[] => spec.nodes.filter((n) => n.group === groupId).map((n) => leaf(n.id));
  const groups: ElkNode[] = spec.groups
    .map((g) => ({
      id: groupElkId(g.id),
      children: grouped(g.id),
      layoutOptions: {
        ...spacing,
        'elk.padding': `[top=${GROUP_PAD.top},left=${GROUP_PAD.left},bottom=${GROUP_PAD.bottom},right=${GROUP_PAD.right}]`,
      },
    }))
    .filter((g) => g.children.length > 0);
  const loose = spec.nodes.filter((n) => n.group === undefined || !groupIds.has(n.group)).map((n) => leaf(n.id));
  return {
    id: ROOT,
    layoutOptions: {
      ...spacing,
      'elk.algorithm': 'layered',
      'elk.direction': spec.direction === 'TB' ? 'DOWN' : 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.json.edgeCoords': 'ROOT',
      'elk.spacing.componentComponent': String(SPACING_LAYER),
    },
    children: [...groups, ...loose],
    edges: spec.edges.map((e) => ({
      id: e.id, sources: [e.from], targets: [e.to],
      labels: e.label
        ? [{ text: e.label, width: labelWidth(e.label), height: 16, layoutOptions: { 'elk.edgeLabels.inline': 'true' } }]
        : [],
    })),
  };
}

/** Leaf boxes in absolute coordinates (ELK reports children relative to their parent). */
function absoluteLeaves(node: ElkNode, originX: number, originY: number): Box[] {
  return (node.children ?? []).flatMap((child) => {
    const x = originX + (child.x ?? 0);
    const y = originY + (child.y ?? 0);
    if (child.children) return absoluteLeaves(child, x, y);
    return [{ id: child.id, x, y, width: child.width ?? NODE_W, height: child.height ?? NODE_H }];
  });
}

/** Every edge in the laid-out graph, at any depth (ELK moves an edge to the group that contains both its ends). */
function allEdges(node: ElkNode): ElkExtendedEdge[] {
  return [...(node.edges ?? []), ...(node.children ?? []).flatMap(allEdges)];
}

/** ELK's orthogonal route for an edge, when it drew it as one plain line. */
function routeOf(edge: ElkExtendedEdge): Route[] {
  const section = edge.sections?.length === 1 ? edge.sections[0] : undefined;
  if (!section) return [];
  const label = edge.labels?.[0];
  const hasLabel = label && label.x !== undefined && label.y !== undefined;
  return [{
    id: edge.id,
    points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(({ x, y }) => ({ x, y })),
    label: hasLabel ? { x: label.x! + (label.width ?? 0) / 2, y: label.y! + (label.height ?? 0) / 2 } : undefined,
  }];
}

type Direction = DiagramSpec['direction'];

/** ELK's own answer for the graph drawn in `direction`: plate boxes, group regions and a route per edge. */
async function layoutRaw(spec: DiagramSpec, direction: Direction): Promise<DiagramLayout> {
  if (spec.nodes.length === 0) return { nodes: [], groups: [], edges: [] };
  // ELK is large and needs no DOM; it loads the first time a diagram is shown and runs on the main thread.
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const laid = await new ELK().layout(elkGraph({ ...spec, direction }));
  const nodes = absoluteLeaves(laid, 0, 0);
  return { nodes, groups: groupBoxes(spec, nodes), edges: allEdges(laid).flatMap(routeOf) };
}

/**
 * The graph laid out both ways. The spec's direction is a preference; the
 * view draws whichever of the two fits its stage better.
 */
export async function layoutBoth(spec: DiagramSpec): Promise<Record<Direction, DiagramLayout>> {
  const [LR, TB] = await Promise.all([layoutRaw(spec, 'LR'), layoutRaw(spec, 'TB')]);
  return { LR, TB };
}

/**
 * Lays a diagram out with ELK's layered algorithm (orthogonal routing, the
 * spec's direction). Stored `positions` win over ELK's for those nodes, and a
 * group's region always wraps wherever its plates ended up. `edges` carries
 * ELK's orthogonal route for each edge, valid while both its ends stay put.
 */
export async function layoutDiagram(spec: DiagramSpec, positions?: Positions): Promise<DiagramLayout> {
  const raw = await layoutRaw(spec, spec.direction);
  const nodes = withPositions(raw.nodes, positions);
  // A route is only true to the picture while both of its ends sit where ELK put them.
  const pinned = new Set(Object.keys(positions ?? {}));
  const ends = new Map(spec.edges.map((e) => [e.id, e]));
  const edges = (raw.edges ?? []).filter((route) => {
    const edge = ends.get(route.id);
    return edge !== undefined && !pinned.has(edge.from) && !pinned.has(edge.to);
  });
  return { nodes, groups: groupBoxes(spec, nodes), edges };
}

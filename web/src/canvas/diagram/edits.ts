/**
 * Structural edits to a diagram, as pure functions from one spec to the next.
 * Each returns the next spec, or the sentence to show when the edit cannot be
 * made (a schema limit, a duplicate), so nothing invalid is ever sent.
 */
import { type DiagramSpec, MAX_EDGES, MAX_NODES, type NodeKind } from '@shared/schema';

export type EditResult = { spec: DiagramSpec; refused?: undefined } | { refused: string; spec?: undefined };

export const NODE_LIMIT_TEXT = `A diagram can hold ${MAX_NODES} nodes`;
export const EDGE_LIMIT_TEXT = `A diagram can hold ${MAX_EDGES} edges`;
export const NEW_NODE_LABEL = 'New node';

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** An id of the form `n_` + four base-36 characters that no node of the spec has. */
export function newNodeId(spec: DiagramSpec, random: () => number = Math.random): string {
  const taken = new Set(spec.nodes.map((n) => n.id));
  for (;;) {
    const tail = Array.from({ length: 4 }, () => ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)] ?? '0').join('');
    if (!taken.has(`n_${tail}`)) return `n_${tail}`;
  }
}

export function addNode(spec: DiagramSpec, id: string): EditResult {
  if (spec.nodes.length >= MAX_NODES) return { refused: NODE_LIMIT_TEXT };
  return { spec: { ...spec, nodes: [...spec.nodes, { id, label: NEW_NODE_LABEL, kind: 'service' }] } };
}

/** A `data` edge from one node to another, with the id the schema would give it. */
export function connect(spec: DiagramSpec, from: string, to: string): EditResult {
  const id = `${from}->${to}`;
  const has = (nodeId: string): boolean => spec.nodes.some((n) => n.id === nodeId);
  if (from === to) return { refused: "A node can't be connected to itself" };
  if (!has(from) || !has(to)) return { refused: 'Both ends of a connection must be nodes on this diagram' };
  if (spec.edges.some((e) => e.id === id || (e.from === from && e.to === to))) return { refused: 'Those two are already connected' };
  if (spec.edges.length >= MAX_EDGES) return { refused: EDGE_LIMIT_TEXT };
  return { spec: { ...spec, edges: [...spec.edges, { id, from, to, kind: 'data' }] } };
}

/** Removes a node and every edge that touched it. */
export function deleteNode(spec: DiagramSpec, id: string): DiagramSpec {
  return {
    ...spec,
    nodes: spec.nodes.filter((n) => n.id !== id),
    edges: spec.edges.filter((e) => e.from !== id && e.to !== id),
  };
}

export function deleteEdge(spec: DiagramSpec, id: string): DiagramSpec {
  return { ...spec, edges: spec.edges.filter((e) => e.id !== id) };
}

export function setKind(spec: DiagramSpec, id: string, kind: NodeKind): DiagramSpec {
  return { ...spec, nodes: spec.nodes.map((n) => (n.id === id ? { ...n, kind } : n)) };
}

export function setLabel(spec: DiagramSpec, id: string, label: string): DiagramSpec {
  return { ...spec, nodes: spec.nodes.map((n) => (n.id === id ? { ...n, label } : n)) };
}

/** Sets an edge's label; an empty label removes it. */
export function setEdgeLabel(spec: DiagramSpec, id: string, label: string): DiagramSpec {
  return {
    ...spec,
    edges: spec.edges.map((e) => {
      if (e.id !== id) return e;
      const { label: _old, ...rest } = e;
      return label === '' ? rest : { ...rest, label };
    }),
  };
}

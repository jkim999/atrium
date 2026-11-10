import type { DiagramSpec, Positions } from '@shared/schema';

/** Every plate is the same size, as stations are on a diagram. */
export const NODE_W = 176;
export const NODE_H = 56;
export const SPACING_NODE = 48;
export const SPACING_LAYER = 72;
/** Room a group leaves around its plates; the top is deeper to clear the label tab. */
export const GROUP_PAD = { top: 32, right: 16, bottom: 16, left: 16 } as const;

export type Box = { id: string; x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };
/** An edge as the layout routed it: the corners of an orthogonal line, and where its label sits. */
export type Route = { id: string; points: Point[]; label?: Point };
export type DiagramLayout = { nodes: Box[]; groups: Box[]; edges?: Route[] };

/** Node boxes with stored positions laid over the computed ones. */
export function withPositions(nodes: readonly Box[], positions?: Positions): Box[] {
  if (!positions) return [...nodes];
  return nodes.map((n) => {
    const stored = positions[n.id];
    return stored ? { ...n, x: stored.x, y: stored.y } : n;
  });
}

/**
 * Where every plate is drawn: a stored position first, else the layout's. A
 * node the layout has not placed yet appears only if it has a stored position
 * (a node the owner just added does), so it never waits on a new layout.
 */
export function boxesFor(spec: DiagramSpec, laidOut: readonly Box[], positions?: Positions): Box[] {
  const laid = new Map(laidOut.map((b) => [b.id, b]));
  return spec.nodes.flatMap((n) => {
    const at = positions?.[n.id] ?? laid.get(n.id);
    return at ? [{ id: n.id, x: at.x, y: at.y, width: NODE_W, height: NODE_H }] : [];
  });
}

/** Each group's region: the bounding box of its member plates plus padding. Empty groups are dropped. */
export function groupBoxes(spec: DiagramSpec, nodes: readonly Box[]): Box[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return spec.groups.flatMap((group) => {
    const members = spec.nodes.flatMap((n) => {
      const box = n.group === group.id ? byId.get(n.id) : undefined;
      return box ? [box] : [];
    });
    if (members.length === 0) return [];
    const left = Math.min(...members.map((m) => m.x)) - GROUP_PAD.left;
    const top = Math.min(...members.map((m) => m.y)) - GROUP_PAD.top;
    const right = Math.max(...members.map((m) => m.x + m.width)) + GROUP_PAD.right;
    const bottom = Math.max(...members.map((m) => m.y + m.height)) + GROUP_PAD.bottom;
    return [{ id: group.id, x: left, y: top, width: right - left, height: bottom - top }];
  });
}

/** Changes only when the graph's shape does; a rename must not trigger a new layout. */
export function topologyKey(spec: DiagramSpec): string {
  return JSON.stringify([
    spec.direction,
    spec.nodes.map((n) => [n.id, n.group ?? '']),
    spec.edges.map((e) => [e.from, e.to]),
    spec.groups.map((g) => g.id),
  ]);
}

/** Fit never enlarges past 1 and never shrinks labels below a readable size; past that, pan. */
export const FIT_MAX_ZOOM = 1;
export const FIT_MIN_ZOOM = 0.75;
export const FIT_PADDING = 24;

export type Size = { width: number; height: number };
export type Viewport = { x: number; y: number; zoom: number };

/** The rectangle that holds every box, or null when there are none. */
export function boundsOf(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { id: 'bounds', x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The viewport that shows `bounds` in a stage of `size`: centred, as large as
 * fits up to full size. When it would have to shrink below the readable floor
 * it stays at the floor and starts from the top-left corner instead, and the
 * owner pans. `top` keeps a strip at the top clear (the edit toolbar). Null
 * for a stage with no size (hidden): never fit against that.
 */
export function fitViewport(bounds: Box | null, size: Size, top = 0): Viewport | null {
  if (!bounds || size.width <= 0 || size.height <= 0) return null;
  const room = { width: size.width - FIT_PADDING * 2, height: size.height - top - FIT_PADDING * 2 };
  if (room.width <= 0 || room.height <= 0) return null;
  const wanted = Math.min(FIT_MAX_ZOOM, room.width / bounds.width, room.height / bounds.height);
  if (wanted < FIT_MIN_ZOOM) {
    return { zoom: FIT_MIN_ZOOM, x: FIT_PADDING - bounds.x * FIT_MIN_ZOOM, y: top + FIT_PADDING - bounds.y * FIT_MIN_ZOOM };
  }
  return {
    zoom: wanted,
    x: (size.width - bounds.width * wanted) / 2 - bounds.x * wanted,
    y: top + (size.height - top - bounds.height * wanted) / 2 - bounds.y * wanted,
  };
}

/**
 * An SVG path through `points` with each corner rounded to `radius` (less
 * where a segment is too short for it). The line grammar: straight runs, 90°
 * bends, one small fixed radius.
 */
export function roundedPath(points: readonly Point[], radius: number): string {
  const first = points[0];
  if (!first) return '';
  const parts = [`M${first.x},${first.y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const [prev, corner, next] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const inLen = Math.hypot(corner.x - prev.x, corner.y - prev.y);
    const outLen = Math.hypot(next.x - corner.x, next.y - corner.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r <= 0) continue;
    const enter = { x: corner.x - ((corner.x - prev.x) / inLen) * r, y: corner.y - ((corner.y - prev.y) / inLen) * r };
    const leave = { x: corner.x + ((next.x - corner.x) / outLen) * r, y: corner.y + ((next.y - corner.y) / outLen) * r };
    parts.push(`L${enter.x},${enter.y}`, `Q${corner.x},${corner.y} ${leave.x},${leave.y}`);
  }
  const last = points.at(-1)!;
  if (points.length > 1) parts.push(`L${last.x},${last.y}`);
  return parts.join(' ');
}


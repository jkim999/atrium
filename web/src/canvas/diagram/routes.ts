import type { DiagramSpec } from '@shared/schema';
import type { Box, Route } from './geometry';
import { labelPoint, pathCrosses, routeAround } from './router';

/**
 * The line each edge is drawn along. The layout's own route is kept while it
 * is still true to the picture: both ends sit where the layout put them and no
 * plate has been moved onto it. Any other edge is routed around the plates as
 * they stand. An edge with no entry falls back to a plain stepped line.
 */
export function routesFor(
  spec: DiagramSpec, routes: readonly Route[], laidOut: readonly Box[], shown: readonly Box[],
  horizontal: boolean = spec.direction !== 'TB',
): Map<string, Route> {
  const laid = new Map(laidOut.map((b) => [b.id, b]));
  const at = new Map(shown.map((b) => [b.id, b]));
  const moved = (id: string): boolean => {
    const [a, b] = [laid.get(id), at.get(id)];
    return !a || !b || a.x !== b.x || a.y !== b.y;
  };
  const fromLayout = new Map(routes.map((r) => [r.id, r]));
  const out = new Map<string, Route>();
  for (const edge of spec.edges) {
    const kept = fromLayout.get(edge.id);
    const others = shown.filter((b) => b.id !== edge.from && b.id !== edge.to);
    if (kept && !moved(edge.from) && !moved(edge.to) && !pathCrosses(kept.points, others)) {
      out.set(edge.id, kept);
      continue;
    }
    const [source, target] = [at.get(edge.from), at.get(edge.to)];
    const points = source && target && edge.from !== edge.to ? routeAround(source, target, shown, horizontal) : null;
    if (points) out.set(edge.id, { id: edge.id, points, label: labelPoint(points) });
  }
  return out;
}

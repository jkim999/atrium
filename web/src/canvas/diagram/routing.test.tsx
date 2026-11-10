// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DiagramSpec } from '@shared/schema';
import {
  type Box, type DiagramLayout, FIT_MIN_ZOOM, FIT_PADDING, NODE_H, NODE_W, type Point, boundsOf, fitViewport, fitZoom, overflowsFit, wholeViewport,
  labelScale, matchDirection, pickDirection, structureKey,
} from './geometry';
import { CLEARANCE, labelPoint, pathCrosses, routeAround, simplify } from './router';
import { routesFor } from './routes';

const box = (id: string, x: number, y: number): Box => ({ id, x, y, width: NODE_W, height: NODE_H });
const orthogonal = (points: Point[]): boolean => points.slice(1).every((p, i) => p.x === points[i]!.x || p.y === points[i]!.y);
const bends = (points: Point[]): number => Math.max(0, points.length - 2);

describe('routeAround', () => {
  it('draws a straight line between two plates on one level', () => {
    const [a, b] = [box('a', 0, 0), box('b', 400, 0)];
    expect(routeAround(a, b, [a, b], true)).toEqual([{ x: NODE_W, y: NODE_H / 2 }, { x: 400, y: NODE_H / 2 }]);
  });

  it('goes around a plate that sits between the two ends', () => {
    const [a, wall, b] = [box('a', 0, 0), box('wall', 300, 0), box('b', 600, 0)];
    const path = routeAround(a, b, [a, wall, b], true)!;
    expect(path[0]).toEqual({ x: NODE_W, y: NODE_H / 2 });
    expect(path.at(-1)).toEqual({ x: 600, y: NODE_H / 2 });
    expect(orthogonal(path)).toBe(true);
    expect(pathCrosses(path, [wall])).toBe(false);
    expect(pathCrosses(path.slice(1, -1), [a, b])).toBe(false);
    expect(bends(path)).toBe(4);
  });

  it('still enters the target from upstream when the target was dragged behind the source', () => {
    const [a, b] = [box('a', 600, 0), box('b', 0, 200)];
    const path = routeAround(a, b, [a, b], true)!;
    expect(orthogonal(path)).toBe(true);
    expect(path[1]!.x).toBeGreaterThanOrEqual(a.x + NODE_W + CLEARANCE); // leaves to the right
    expect(path.at(-2)).toEqual({ x: b.x - CLEARANCE, y: b.y + NODE_H / 2 }); // arrives from the left
    expect(pathCrosses(path, [a, b])).toBe(false);
  });

  it('routes top to bottom for a TB diagram', () => {
    const [a, b] = [box('a', 0, 0), box('b', 300, 300)];
    const path = routeAround(a, b, [a, b], false)!;
    expect(path[0]).toEqual({ x: NODE_W / 2, y: NODE_H });
    expect(path.at(-1)).toEqual({ x: 300 + NODE_W / 2, y: 300 });
    expect(orthogonal(path)).toBe(true);
  });

  it('gives up when the plates are packed too tightly to pass', () => {
    const [a, b] = [box('a', 0, 0), box('b', NODE_W + 10, 0)];
    expect(routeAround(a, b, [a, b], true)).toBeNull();
    // With a little room it passes closer than usual rather than giving up.
    const [c, d] = [box('c', 0, 0), box('d', NODE_W + 20, 100)];
    expect(orthogonal(routeAround(c, d, [c, d], true)!)).toBe(true);
  });

  it('simplify drops points on a straight run; labelPoint is the middle of the longest run', () => {
    const line = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 10 }];
    expect(simplify(line)).toEqual([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 10 }]);
    expect(labelPoint(simplify(line))).toEqual({ x: 20, y: 0 });
  });
});

describe('routesFor', () => {
  const spec: DiagramSpec = {
    direction: 'LR',
    nodes: ['a', 'b', 'c'].map((id) => ({ id, label: id, kind: 'service' as const })),
    edges: [{ id: 'a->b', from: 'a', to: 'b', kind: 'data' }, { id: 'a->c', from: 'a', to: 'c', kind: 'data' }],
    groups: [],
  };
  const laid = [box('a', 0, 0), box('b', 600, 0), box('c', 600, 200)];
  const straight = { id: 'a->b', points: [{ x: NODE_W, y: 28 }, { x: 600, y: 28 }] };
  const stepped = { id: 'a->c', points: [{ x: NODE_W, y: 28 }, { x: 400, y: 28 }, { x: 400, y: 228 }, { x: 600, y: 228 }] };

  it('keeps the layout route while both ends are where the layout put them', () => {
    const routes = routesFor(spec, [straight, stepped], laid, laid);
    expect(routes.get('a->b')).toBe(straight);
    expect(routes.get('a->c')).toBe(stepped);
  });

  it('re-routes an edge whose end moved, and one that a moved plate now sits on', () => {
    const shown = [box('a', 0, 0), box('b', 600, 0), box('c', 300, 0)]; // c dragged onto the a→b line
    const routes = routesFor(spec, [straight, stepped], laid, shown);
    const ab = routes.get('a->b')!;
    expect(ab).not.toBe(straight);
    expect(pathCrosses(ab.points, [shown[2]!])).toBe(false);
    const ac = routes.get('a->c')!;
    expect(ac.points.at(-1)).toEqual({ x: 300, y: 28 });
    expect(orthogonal(ab.points) && orthogonal(ac.points)).toBe(true);
  });
});

describe('fitViewport', () => {
  const eleven = boundsOf([box('first', 0, 0), box('last', 1900, 500)])!;

  it('never fits against a stage with no size', () => {
    expect(fitViewport(eleven, { width: 0, height: 0 })).toBeNull();
    expect(fitViewport(eleven, { width: 800, height: 0 })).toBeNull();
    expect(fitViewport(null, { width: 800, height: 600 })).toBeNull();
  });

  it('centres a diagram that fits, never enlarging it', () => {
    const small = boundsOf([box('a', 100, 100), box('b', 400, 100)])!;
    const v = fitViewport(small, { width: 1000, height: 600 })!;
    expect(v.zoom).toBe(1);
    expect(v.x + (small.x + small.width / 2) * v.zoom).toBeCloseTo(500);
    expect(v.y + (small.y + small.height / 2) * v.zoom).toBeCloseTo(300);
  });

  it('shrinks to fit down to the readable floor', () => {
    const wide = boundsOf([box('a', 0, 0), box('b', 1000, 0)])!;
    const v = fitViewport(wide, { width: 1050, height: 600 })!;
    expect(FIT_MIN_ZOOM).toBe(0.5);
    expect(v.zoom).toBeGreaterThanOrEqual(FIT_MIN_ZOOM);
    expect(v.zoom).toBeLessThan(1);
    expect(v.x + wide.x * v.zoom).toBeCloseTo(FIT_PADDING);
  });

  it('knows when a readable fit leaves part of the diagram off-stage, and can show all of it instead', () => {
    const stage = { width: 800, height: 600 };
    const small = boundsOf([box('a', 100, 100), box('b', 400, 100)])!;
    expect(overflowsFit(small, stage)).toBe(false);
    expect(overflowsFit(eleven, stage)).toBe(true);
    expect(overflowsFit(null, stage)).toBe(false);
    expect(overflowsFit(eleven, { width: 0, height: 0 })).toBe(false);
    // The readable fit starts at the corner; the whole view is centred and smaller.
    expect(fitViewport(eleven, stage)!.zoom).toBe(FIT_MIN_ZOOM);
    const whole = wholeViewport(eleven, stage)!;
    expect(whole.zoom).toBeLessThan(FIT_MIN_ZOOM);
    expect(whole.x + (eleven.x + eleven.width / 2) * whole.zoom).toBeCloseTo(400);
    expect(eleven.width * whole.zoom).toBeLessThanOrEqual(800 - FIT_PADDING * 2 + 0.001);
    // Never below what the stage can draw.
    const vast = boundsOf([box('a', 0, 0), box('b', 40_000, 0)])!;
    expect(wholeViewport(vast, stage)!.zoom).toBe(0.25);
    expect(wholeViewport(eleven, { width: 0, height: 600 })).toBeNull();
  });

  it('keeps a strip at the top clear when asked (the edit toolbar)', () => {
    const small = boundsOf([box('a', 0, 0)])!;
    const v = fitViewport(small, { width: 600, height: 400 }, 72)!;
    expect(v.y + (small.height / 2) * v.zoom).toBeCloseTo(72 + (400 - 72) / 2);
    expect(fitViewport(eleven, { width: 420, height: 700 }, 72)!.y).toBe(72 + FIT_PADDING);
  });

  it('stays at the floor and starts from the top-left when the diagram cannot fit', () => {
    const v = fitViewport(eleven, { width: 420, height: 700 })!;
    expect(v).toEqual({ zoom: FIT_MIN_ZOOM, x: FIT_PADDING, y: FIT_PADDING });
    const offset = fitViewport({ ...eleven, x: -200, y: 40 }, { width: 420, height: 700 })!;
    expect(offset.x + -200 * offset.zoom).toBe(FIT_PADDING);
    expect(offset.y + 40 * offset.zoom).toBe(FIT_PADDING);
  });
});

describe('direction', () => {
  const layout = (boxes: Box[]): DiagramLayout => ({ nodes: boxes, groups: [], edges: [] });
  // Five plates in a row when drawn left to right, in a column when drawn top to bottom.
  const row = layout([0, 1, 2, 3, 4].map((i) => box(`n${i}`, i * 248, 0)));
  const column = layout([0, 1, 2, 3, 4].map((i) => box(`n${i}`, 0, i * 128)));
  const both = { LR: row, TB: column };

  it('fitZoom is how large the layout could be drawn, never above full size', () => {
    expect(fitZoom(row, { width: 4000, height: 2000 })).toBe(1);
    expect(fitZoom(row, { width: 748, height: 700 })).toBeCloseTo((748 - 48) / 1168);
    expect(fitZoom(row, { width: 0, height: 0 })).toBe(0);
  });

  it('draws the way that fits the stage larger', () => {
    expect(pickDirection(both, { width: 748, height: 720 }, 'LR')).toBe('TB'); // a tall narrow panel
    expect(pickDirection(both, { width: 1300, height: 300 }, 'TB')).toBe('LR'); // a wide shallow one
  });

  it("keeps the spec's direction when the two fit within 10% of each other", () => {
    expect(pickDirection(both, { width: 4000, height: 4000 }, 'LR')).toBe('LR'); // both at full size
    expect(pickDirection(both, { width: 4000, height: 4000 }, 'TB')).toBe('TB');
    const nearlySquare = { LR: layout([box('a', 0, 0), box('b', 600, 500)]), TB: layout([box('a', 0, 0), box('b', 560, 540)]) };
    expect(pickDirection(nearlySquare, { width: 500, height: 500 }, 'LR')).toBe('LR');
  });

  it('matchDirection finds the layout stored positions were made in', () => {
    const moved = { n0: { x: 0, y: 0 }, n1: { x: 0, y: 128 }, n2: { x: 900, y: 900 } }; // two still where TB put them
    expect(matchDirection(both, moved, 'LR')).toBe('TB');
    expect(matchDirection(both, { n2: { x: 900, y: 900 } }, 'LR')).toBe('LR'); // nothing to tell by: the spec's
  });

  it('structureKey ignores direction, labels of nodes and positions', () => {
    const spec: DiagramSpec = { direction: 'LR', nodes: [{ id: 'a', label: 'A', kind: 'service' }], edges: [], groups: [] };
    expect(structureKey({ ...spec, direction: 'TB' })).toBe(structureKey(spec));
    expect(structureKey({ ...spec, nodes: [{ id: 'a', label: 'Renamed', kind: 'store' }] })).toBe(structureKey(spec));
    expect(structureKey({ ...spec, nodes: [...spec.nodes, { id: 'b', label: 'B', kind: 'service' }] })).not.toBe(structureKey(spec));
  });
});

describe('labelScale', () => {
  it('is 1 at normal zoom and grows so type never shows below 10.5px', () => {
    expect(labelScale(1)).toBe(1);
    expect(labelScale(0.75)).toBe(1);
    expect(labelScale(0.5)).toBe(1.5);
    for (const zoom of [0.69, 0.6, 0.5, 0.3]) expect(14 * labelScale(zoom) * zoom).toBeGreaterThanOrEqual(10.4);
  });
});

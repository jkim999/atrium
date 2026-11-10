// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DiagramSpec } from '@shared/schema';
import { NODE_H, NODE_W, type Box, roundedPath, topologyKey } from './geometry';
import { layoutBoth, layoutDiagram } from './layout';

const spec: DiagramSpec = {
  direction: 'LR',
  nodes: [
    { id: 'a', label: 'A', kind: 'client' },
    { id: 'b', label: 'B', kind: 'service', group: 'g' },
    { id: 'c', label: 'C', kind: 'service', group: 'g' },
    { id: 'd', label: 'D', kind: 'store' },
    { id: 'e', label: 'E', kind: 'queue' },
    { id: 'f', label: 'F', kind: 'external' },
  ],
  edges: [
    { id: 'a->b', from: 'a', to: 'b', kind: 'call' },
    { id: 'a->c', from: 'a', to: 'c', kind: 'call' },
    { id: 'b->d', from: 'b', to: 'd', kind: 'data' },
    { id: 'c->e', from: 'c', to: 'e', kind: 'event' },
    { id: 'e->f', from: 'e', to: 'f', kind: 'depends' },
  ],
  groups: [{ id: 'g', label: 'Core' }],
};

const overlap = (p: Box, q: Box): boolean =>
  p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;

describe('layoutDiagram', () => {
  it('returns non-overlapping boxes for a 6-node graph and respects a stored position', async () => {
    const free = await layoutDiagram(spec);
    expect(free.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    for (const n of free.nodes) expect([n.width, n.height]).toEqual([NODE_W, NODE_H]);
    free.nodes.forEach((p, i) => free.nodes.slice(i + 1).forEach((q) => expect(overlap(p, q)).toBe(false)));

    const at = (id: string): Box => free.nodes.find((n) => n.id === id)!;
    expect(at('a').x).toBeLessThan(at('b').x); // LR: callers sit left of what they call
    expect(at('b').x).toBeLessThan(at('d').x);

    const group = free.groups.find((g) => g.id === 'g')!;
    for (const id of ['b', 'c']) {
      expect(at(id).x).toBeGreaterThan(group.x);
      expect(at(id).y).toBeGreaterThan(group.y);
      expect(at(id).x + NODE_W).toBeLessThan(group.x + group.width);
    }

    // Every edge is routed as an orthogonal line that starts and ends on its plates' edges.
    expect(free.edges!.map((r) => r.id).sort()).toEqual(spec.edges.map((e) => e.id).sort());
    for (const route of free.edges!) {
      expect(route.points.length).toBeGreaterThanOrEqual(2);
      route.points.slice(1).forEach((p, i) => {
        const q = route.points[i]!;
        expect(Math.abs(p.x - q.x) < 0.01 || Math.abs(p.y - q.y) < 0.01).toBe(true);
      });
    }
    const ab = free.edges!.find((r) => r.id === 'a->b')!;
    expect(ab.points[0]!.x).toBeCloseTo(at('a').x + NODE_W, 0);
    expect(ab.points.at(-1)!.x).toBeCloseTo(at('b').x, 0);

    const pinned = await layoutDiagram(spec, { d: { x: 900, y: 420 } });
    expect(pinned.edges!.some((r) => r.id === 'b->d')).toBe(false); // its end was moved; the route no longer holds
    expect(pinned.edges!.some((r) => r.id === 'a->b')).toBe(true);
    expect(pinned.nodes.find((n) => n.id === 'd')).toMatchObject({ x: 900, y: 420 });
    expect(pinned.nodes.find((n) => n.id === 'a')).toMatchObject({ x: at('a').x, y: at('a').y });
  }, 20_000);

  it('layoutBoth lays the same graph out left to right and top to bottom', async () => {
    const both = await layoutBoth(spec);
    const span = (boxes: Box[]) => ({
      width: Math.max(...boxes.map((b) => b.x + b.width)) - Math.min(...boxes.map((b) => b.x)),
      height: Math.max(...boxes.map((b) => b.y + b.height)) - Math.min(...boxes.map((b) => b.y)),
    });
    const [lr, tb] = [span(both.LR.nodes), span(both.TB.nodes)];
    expect(lr.width).toBeGreaterThan(lr.height);
    expect(tb.height).toBeGreaterThan(tb.width);
    expect(both.TB.edges!.map((r) => r.id).sort()).toEqual(spec.edges.map((e) => e.id).sort());
    const down = both.TB.edges!.find((r) => r.id === 'a->b')!;
    expect(down.points.at(-1)!.y).toBeGreaterThan(down.points[0]!.y); // TB lines run downwards
  }, 20_000);

  it('topologyKey ignores labels and follows structure', () => {
    const renamed = { ...spec, nodes: spec.nodes.map((n) => ({ ...n, label: `${n.label}!` })) };
    expect(topologyKey(renamed)).toBe(topologyKey(spec));
    expect(topologyKey({ ...spec, direction: 'TB' })).not.toBe(topologyKey(spec));
  });

  it('roundedPath rounds each corner, less where a run is short', () => {
    expect(roundedPath([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }], 6)).toBe('M0,0 L14,0 Q20,0 20,6 L20,20');
    expect(roundedPath([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 40 }], 6)).toBe('M0,0 L2,0 Q4,0 4,2 L4,40');
  });
});

/**
 * Orthogonal routing around plates that sit wherever the owner put them.
 * ELK routes a whole layout but cannot be asked to route with nodes held in
 * place, so edges whose plates have moved (or that a moved plate now sits on)
 * are routed here: straight runs and 90° bends on a sparse grid of lines that
 * pass just outside every plate, shortest path with a price on each bend.
 */
import type { Box, Point } from './geometry';

/** How far a line stays from a plate it is passing; the tighter one is tried when plates leave no more room. */
export const CLEARANCE = 16;
export const TIGHT_CLEARANCE = 6;
const BEND_COST = 48;
const MAX_CELLS = 24_000;

type Dir = 0 | 1 | 2 | 3; // right, down, left, up
const STEP: readonly Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

const unique = (values: number[]): number[] => [...new Set(values.map((v) => Math.round(v)))].sort((a, b) => a - b);

/** True when the axis-aligned segment a→b passes through the inside of `box` grown by `grow`. */
export function crosses(a: Point, b: Point, box: Box, grow: number): boolean {
  const left = box.x - grow;
  const right = box.x + box.width + grow;
  const top = box.y - grow;
  const bottom = box.y + box.height + grow;
  return Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom;
}

/** True when any segment of the line passes through the inside of any of the boxes. */
export function pathCrosses(points: readonly Point[], boxes: readonly Box[], grow = -1): boolean {
  return points.slice(1).some((p, i) => boxes.some((box) => crosses(points[i]!, p, box, grow)));
}

/** A small binary heap of [cost, state]. */
class Heap {
  private items: [number, number][] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: [number, number]): void {
    const a = this.items;
    a.push(item);
    for (let i = a.length - 1; i > 0;) {
      const parent = (i - 1) >> 1;
      if (a[parent]![0] <= a[i]![0]) break;
      [a[parent], a[i]] = [a[i]!, a[parent]!];
      i = parent;
    }
  }
  pop(): [number, number] | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length === 0 || last === undefined) return top;
    a[0] = last;
    for (let i = 0; ;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < a.length && a[l]![0] < a[m]![0]) m = l;
      if (r < a.length && a[r]![0] < a[m]![0]) m = r;
      if (m === i) break;
      [a[m], a[i]] = [a[i]!, a[m]!];
      i = m;
    }
    return top;
  }
}

type Grid = { xs: number[]; ys: number[]; blocked: (a: Point, b: Point) => boolean };

function gridFor(boxes: readonly Box[], through: readonly Point[], gap: number): Grid {
  const xs = unique([...through.map((p) => p.x), ...boxes.flatMap((b) => [b.x - gap, b.x + b.width + gap])]);
  const ys = unique([...through.map((p) => p.y), ...boxes.flatMap((b) => [b.y - gap, b.y + b.height + gap])]);
  return { xs, ys, blocked: (a, b) => boxes.some((box) => crosses(a, b, box, gap - 1)) };
}

/** Cheapest path over the grid from `from` (leaving in `leave`) to `to` (arriving in `arrive`), or null. */
function search(grid: Grid, from: Point, leave: Dir, to: Point, arrive: Dir): Point[] | null {
  const { xs, ys, blocked } = grid;
  const w = xs.length;
  const at = (ix: number, iy: number): Point => ({ x: xs[ix]!, y: ys[iy]! });
  const key = (ix: number, iy: number, d: Dir): number => (iy * w + ix) * 4 + d;
  const start = key(xs.indexOf(Math.round(from.x)), ys.indexOf(Math.round(from.y)), leave);
  const goalCell = ys.indexOf(Math.round(to.y)) * w + xs.indexOf(Math.round(to.x));
  if (start < 0 || goalCell < 0 || w * ys.length > MAX_CELLS) return null;

  const cost = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const heap = new Heap();
  heap.push([0, start]);
  while (heap.size > 0) {
    const [c, state] = heap.pop()!;
    if (c > (cost.get(state) ?? Infinity)) continue;
    const d = (state % 4) as Dir;
    const cell = (state - d) / 4;
    const [ix, iy] = [cell % w, Math.floor(cell / w)];
    if (cell === goalCell && d === arrive) return trace(prev, state, w, at);
    if (cell === goalCell) {
      // Reached the target's doorstep from the side: one more bend turns it to face the plate.
      const turned = key(ix, iy, arrive);
      if (c + BEND_COST < (cost.get(turned) ?? Infinity)) {
        cost.set(turned, c + BEND_COST);
        prev.set(turned, state);
        heap.push([c + BEND_COST, turned]);
      }
    }
    for (const nd of [0, 1, 2, 3] as const) {
      if ((nd + 2) % 4 === d) continue; // no doubling back
      const [nx, ny] = [ix + STEP[nd]!.x, iy + STEP[nd]!.y];
      if (nx < 0 || ny < 0 || nx >= w || ny >= ys.length || blocked(at(ix, iy), at(nx, ny))) continue;
      const length = Math.abs(xs[nx]! - xs[ix]!) + Math.abs(ys[ny]! - ys[iy]!);
      const next = key(nx, ny, nd);
      const total = c + length + (nd === d ? 0 : BEND_COST);
      if (total >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, total);
      prev.set(next, state);
      heap.push([total, next]);
    }
  }
  return null;
}

function trace(prev: Map<number, number>, end: number, w: number, at: (ix: number, iy: number) => Point): Point[] {
  const out: Point[] = [];
  for (let s: number | undefined = end; s !== undefined; s = prev.get(s)) {
    const cell = (s - (s % 4)) / 4;
    out.unshift(at(cell % w, Math.floor(cell / w)));
  }
  return out;
}

/** Drops points that lie on a straight run between their neighbours. */
export function simplify(points: readonly Point[]): Point[] {
  const distinct = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  return distinct.filter((p, i) => {
    const [a, b] = [distinct[i - 1], distinct[i + 1]];
    if (!a || !b) return true;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}

/**
 * An orthogonal line from `source` to `target` that stays outside every box.
 * It leaves the source on its downstream side and enters the target on its
 * upstream side (right → left when `horizontal`, bottom → top otherwise), as
 * laid-out edges do. Null when no such line exists (plates packed too tightly).
 */
export function routeAround(source: Box, target: Box, boxes: readonly Box[], horizontal: boolean): Point[] | null {
  const dir: Dir = horizontal ? 0 : 1;
  const step = STEP[dir]!;
  const round = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });
  const from = round(horizontal
    ? { x: source.x + source.width, y: source.y + source.height / 2 }
    : { x: source.x + source.width / 2, y: source.y + source.height });
  const to = round(horizontal
    ? { x: target.x, y: target.y + target.height / 2 }
    : { x: target.x + target.width / 2, y: target.y });
  for (const gap of [CLEARANCE, TIGHT_CLEARANCE]) {
    const out = { x: from.x + step.x * gap, y: from.y + step.y * gap };
    const into = { x: to.x - step.x * gap, y: to.y - step.y * gap };
    const path = search(gridFor(boxes.map(rounded), [out, into], gap), out, dir, into, dir);
    if (path) return simplify([from, ...path, to]);
  }
  return null;
}

const rounded = (b: Box): Box => ({ ...b, x: Math.round(b.x), y: Math.round(b.y) });

/** Where a label sits on a routed line: the middle of its longest run. */
export function labelPoint(points: readonly Point[]): Point | undefined {
  let best: { length: number; at: Point } | undefined;
  points.slice(1).forEach((p, i) => {
    const q = points[i]!;
    const length = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
    if (!best || length > best.length) best = { length, at: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } };
  });
  return best?.at;
}

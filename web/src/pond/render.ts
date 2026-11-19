/**
 * The pond as characters. `rasterize` turns a world into a grid of glyphs (pure, so it can be
 * tested without a canvas); `paint` puts that grid on a 2D context.
 */
import { RIPPLE_LIFE, SEGMENTS, vary, type Koi, type World } from './sim';

/** Index 0 is empty water; 1–9 are a koi's body from thin to dense; then a ripple's two ages, and food. */
export const GLYPHS = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@', 'o', '·', '•'] as const;
export const RIPPLE_NEW = 10;
export const RIPPLE_OLD = 11;
export const FOOD = 12;
const DENSEST = 9;

/** `owner` values that are not a koi's index. */
export const WATER = -1;
export const RING = -2;
export const PELLET = -3;
export const SPECK = -4;

export type Raster = {
  cols: number;
  rows: number;
  glyph: Uint8Array;
  /** The koi (index into `world.koi`) a cell belongs to, or one of the constants above. */
  owner: Int16Array;
  /** 1 where a koi's patch falls: its coloured markings. */
  patch: Uint8Array;
};

type Grid = { cols: number; rows: number; cw: number; ch: number; ink: Float32Array; owner: Int16Array; patch: Uint8Array };

/** Lay one soft disc into the grid; where discs overlap the denser one wins. */
function stamp(g: Grid, x: number, y: number, r: number, gain: number, owner: number, patch: number): void {
  const c0 = Math.max(0, Math.floor((x - r) / g.cw));
  const c1 = Math.min(g.cols - 1, Math.floor((x + r) / g.cw));
  const r0 = Math.max(0, Math.floor((y - r) / g.ch));
  const r1 = Math.min(g.rows - 1, Math.floor((y + r) / g.ch));
  for (let row = r0; row <= r1; row += 1) {
    for (let col = c0; col <= c1; col += 1) {
      const d = Math.hypot((col + 0.5) * g.cw - x, (row + 0.5) * g.ch - y);
      const v = gain * Math.min(1, 1.25 - d / r);
      const at = row * g.cols + col;
      if (v > (g.ink[at] as number)) {
        g.ink[at] = v;
        g.owner[at] = owner;
        g.patch[at] = patch;
      }
    }
  }
}

/** Half the body's width at `u` along it (0 nose, 1 tail root), as a share of its length. */
export function girth(u: number): number {
  if (u < 0.25) return 0.095 + (u / 0.25) * 0.06;
  if (u < 0.55) return 0.155 - ((u - 0.25) / 0.3) * 0.04;
  return Math.max(0.03, 0.115 - ((u - 0.55) / 0.45) * 0.09);
}

/** The spine as it is drawn: the trailed points, swung side to side by the swimming stroke, more toward the tail. */
export function bodyPoints(k: Koi): { x: number; y: number; nx: number; ny: number }[] {
  const sway = k.length * 0.05 * (0.45 + Math.min(1, k.speed / 60));
  return Array.from({ length: SEGMENTS }, (_, i) => {
    const x = k.spine[i * 2] ?? k.x;
    const y = k.spine[i * 2 + 1] ?? k.y;
    const ax = k.spine[Math.max(0, i - 1) * 2] ?? x;
    const ay = k.spine[Math.max(0, i - 1) * 2 + 1] ?? y;
    const bx = k.spine[Math.min(SEGMENTS - 1, i + 1) * 2] ?? x;
    const by = k.spine[Math.min(SEGMENTS - 1, i + 1) * 2 + 1] ?? y;
    const d = Math.hypot(ax - bx, ay - by) || 1;
    const nx = -(ay - by) / d;
    const ny = (ax - bx) / d;
    const u = i / (SEGMENTS - 1);
    const off = Math.sin(k.phase - i * 0.6) * sway * u ** 1.5;
    return { x: x + nx * off, y: y + ny * off, nx, ny };
  });
}

function drawKoi(g: Grid, k: Koi, index: number): void {
  const pts = bodyPoints(k);
  const last = SEGMENTS - 1;
  for (let i = 0; i < last; i += 1) {
    const a = pts[i] as (typeof pts)[number];
    const b = pts[i + 1] as (typeof pts)[number];
    for (let s = 0; s < 2; s += 1) {
      const f = s / 2;
      const u = (i + f) / last;
      // Markings: a few broad patches along the back, different for every koi.
      const patch = vary(k.seed, 20 + Math.floor(u * 4.5)) > 0.42 ? 1 : 0;
      stamp(g, a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, k.length * girth(u), 1, index, patch);
    }
  }
  // Pectoral fins: a pair behind the head, swept back, beating a little.
  const fin = pts[3] as (typeof pts)[number];
  const back = pts[4] as (typeof pts)[number];
  const beat = 1.35 + Math.sin(k.phase * 0.8) * 0.2;
  for (const side of [-1, 1]) {
    const reach = k.length * girth(0.27) * beat;
    stamp(g, (fin.x + back.x) / 2 + fin.nx * reach * side, (fin.y + back.y) / 2 + fin.ny * reach * side, k.length * 0.075, 0.5, index, 0);
  }
  // The tail: two lobes fanning out from the last point of the spine.
  const root = pts[last] as (typeof pts)[number];
  const before = pts[last - 1] as (typeof pts)[number];
  const dx = root.x - before.x;
  const dy = root.y - before.y;
  const d = Math.hypot(dx, dy) || 1;
  for (let n = 1; n <= 3; n += 1) {
    const out = (n / 3) * k.length * 0.16;
    const spread = (n / 3) * k.length * 0.11;
    for (const side of [-1, 1]) {
      stamp(g, root.x + (dx / d) * out + root.nx * spread * side, root.y + (dy / d) * out + root.ny * spread * side, k.length * 0.055, 0.62 - n * 0.08, index, 0);
    }
  }
}

function setIfWater(g: Grid, x: number, y: number, glyph: number, owner: number, out: Raster): void {
  const col = Math.floor(x / g.cw);
  const row = Math.floor(y / g.ch);
  if (col < 0 || row < 0 || col >= g.cols || row >= g.rows) return;
  const at = row * g.cols + col;
  if ((g.ink[at] as number) >= 0.14) return;
  out.glyph[at] = glyph;
  out.owner[at] = owner;
}

/** The world as a grid of `cols` × `rows` cells, each `cw` × `ch` px. */
export function rasterize(world: World, cols: number, rows: number, cw: number, ch: number): Raster {
  const size = cols * rows;
  const g: Grid = { cols, rows, cw, ch, ink: new Float32Array(size), owner: new Int16Array(size).fill(WATER), patch: new Uint8Array(size) };
  world.koi.forEach((k, index) => drawKoi(g, k, index));
  const out: Raster = { cols, rows, glyph: new Uint8Array(size), owner: g.owner, patch: g.patch };
  for (let at = 0; at < size; at += 1) {
    const v = g.ink[at] as number;
    if (v >= 0.14) out.glyph[at] = Math.min(DENSEST, Math.max(1, Math.floor(v * 10)));
    else {
      out.owner[at] = WATER;
      // Still water is not empty: a sparse scatter of specks that never moves.
      if (vary(at * 0.618, 3) < 0.011) {
        out.glyph[at] = RIPPLE_OLD;
        out.owner[at] = SPECK;
      }
    }
  }
  for (const r of world.ripples) {
    const age = world.t - r.born;
    const radius = 10 + age * 92 * (0.6 + r.strength * 0.5);
    const steps = Math.max(8, Math.ceil((Math.PI * 2 * radius) / cw));
    const glyph = age < RIPPLE_LIFE * 0.25 ? RIPPLE_NEW : RIPPLE_OLD;
    for (let n = 0; n < steps; n += 1) {
      // The ring thins as it ages: fewer and fewer of its points are drawn.
      if (vary(n * 0.37 + r.born, 7) < age / RIPPLE_LIFE - 0.15) continue;
      const a = (n / steps) * Math.PI * 2;
      setIfWater(g, r.x + Math.cos(a) * radius, r.y + Math.sin(a) * radius * 0.86, glyph, RING, out);
    }
  }
  for (const f of world.food) setIfWater(g, f.x, f.y, FOOD, PELLET, out);
  return out;
}

export type Palette = {
  /** A koi's body, and its markings, by attention. */
  body: string;
  marks: Record<Koi['attention'], string>;
  water: string;
  ring: string;
  food: string;
};

export type PaintOptions = { cw: number; ch: number; font: string; palette: Palette; koi: readonly Koi[]; lit: string | null };

/** Draw a raster. Cells are grouped by ink so the context changes colour a handful of times, not once per cell. */
export function paint(ctx: CanvasRenderingContext2D, raster: Raster, o: PaintOptions): void {
  const { cols, rows, glyph, owner, patch } = raster;
  ctx.clearRect(0, 0, cols * o.cw, rows * o.ch);
  ctx.font = o.font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  const batches = new Map<string, number[]>();
  for (let at = 0; at < glyph.length; at += 1) {
    const code = glyph[at] as number;
    if (code === 0) continue;
    const who = owner[at] as number;
    const k = who >= 0 ? o.koi[who] : undefined;
    const ink = k !== undefined ? (patch[at] === 1 ? o.palette.marks[k.attention] : o.palette.body)
      : who === RING ? o.palette.ring : who === PELLET ? o.palette.food : o.palette.water;
    // A koi that is pointed at stands out; the others step back a little while one is.
    const alpha = k === undefined ? 1 : o.lit === null ? 0.92 : k.id === o.lit ? 1 : 0.5;
    const key = `${ink}|${alpha}`;
    const list = batches.get(key) ?? [];
    list.push(at);
    batches.set(key, list);
  }
  for (const [key, cells] of batches) {
    const [ink, alpha] = key.split('|') as [string, string];
    ctx.fillStyle = ink;
    ctx.globalAlpha = Number(alpha);
    for (const at of cells) {
      ctx.fillText(GLYPHS[glyph[at] as number] as string, ((at % cols) + 0.5) * o.cw, (Math.floor(at / cols) + 0.5) * o.ch);
    }
  }
  ctx.globalAlpha = 1;
}

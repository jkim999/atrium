/**
 * The pond's simulation: koi that wander, come to food, keep off the walls and each other.
 * Pure and deterministic: `step` takes a world and returns the next one, and everything that
 * varies from koi to koi comes from its seed. Each koi stands for a session; how it moves
 * says how that session is doing.
 */
import type { Attention, SessionEntry } from '@shared/schema';

export const SEGMENTS = 12;
export const MAX_KOI = 24;
export const MAX_FOOD = 12;
export const FOOD_RANGE = 320;
export const FOOD_LIFE = 20;
export const RIPPLE_LIFE = 2.4;
export const STARTLE_RANGE = 200;
const WALL_MARGIN = 90;
const MAX_TURN = 2.6;
const POINTER_RANGE = 240;
const POINTER_KEEP = 70;

/** Cruising speed in px/s: a working session swims with purpose, a stopped one barely drifts. */
export const CRUISE: Record<Attention, number> = { needs_you: 24, failed: 5, working: 52, ready: 32, quiet: 17 };

export type Koi = {
  id: string;
  title: string;
  attention: Attention;
  x: number;
  y: number;
  heading: number;
  speed: number;
  /** Nose to tail, px. A session with more turns is a bigger fish. */
  length: number;
  /** Where it is in its swimming stroke. */
  phase: number;
  /** 0–1, fixed for the koi's life. */
  seed: number;
  /** Seconds of fright left. */
  burst: number;
  /** x0, y0, x1, y1 … from the nose back; each point trails the one before it. */
  spine: readonly number[];
};

export type Food = { x: number; y: number; born: number };
export type Ripple = { x: number; y: number; born: number; strength: number };
export type Point = { x: number; y: number };

export type World = {
  w: number;
  h: number;
  t: number;
  koi: readonly Koi[];
  food: readonly Food[];
  ripples: readonly Ripple[];
  pointer: Point | null;
};

export function emptyWorld(w: number, h: number): World {
  return { w, h, t: 0, koi: [], food: [], ripples: [], pointer: null };
}

/** A number in 0–1 from a string, the same every time. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

/** A further 0–1 number drawn from a seed, for the n-th thing that needs one. */
export function vary(seed: number, n: number): number {
  const x = Math.sin((seed + 1) * 12.9898 + n * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The shortest turn from one heading to another, in −π…π. */
export function turnTo(from: number, to: number): number {
  const d = (to - from) % (Math.PI * 2);
  return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d;
}

export function lengthFor(turns: number, w: number, h: number): number {
  const scale = clamp(Math.min(w, h) / 820, 0.6, 1.25);
  return (120 + Math.min(turns, 40) * 2.8) * scale;
}

function straightSpine(x: number, y: number, heading: number, length: number): number[] {
  const gap = length / (SEGMENTS - 1);
  return Array.from({ length: SEGMENTS * 2 }, (_, n) => {
    const i = Math.floor(n / 2);
    return n % 2 === 0 ? x - Math.cos(heading) * gap * i : y - Math.sin(heading) * gap * i;
  });
}

type Source = Pick<SessionEntry, 'id' | 'title' | 'attention' | 'stationCount'>;

function hatch(source: Source, w: number, h: number): Koi {
  const seed = seedOf(source.id);
  const length = lengthFor(source.stationCount, w, h);
  const x = WALL_MARGIN + vary(seed, 1) * Math.max(1, w - WALL_MARGIN * 2);
  const y = WALL_MARGIN + vary(seed, 2) * Math.max(1, h - WALL_MARGIN * 2);
  const heading = vary(seed, 3) * Math.PI * 2;
  return {
    id: source.id, title: source.title, attention: source.attention, x, y, heading, length, seed,
    speed: CRUISE[source.attention], phase: vary(seed, 4) * 6, burst: 0, spine: straightSpine(x, y, heading, length),
  };
}

const ORDER: readonly Attention[] = ['needs_you', 'failed', 'working', 'ready', 'quiet'];

/** The sessions the pond shows: those that matter most first, at most `MAX_KOI`. */
export function choose<T extends Source & { updatedAt: number }>(entries: readonly T[]): T[] {
  return [...entries]
    .sort((a, b) => ORDER.indexOf(a.attention) - ORDER.indexOf(b.attention) || b.updatedAt - a.updatedAt)
    .slice(0, MAX_KOI);
}

/** With no sessions the pond still has fish in it. */
export const STRAYS: readonly Source[] = [
  { id: 'stray-koi-1', title: '', attention: 'quiet', stationCount: 22 },
  { id: 'stray-koi-2', title: '', attention: 'ready', stationCount: 9 },
  { id: 'stray-koi-3', title: '', attention: 'quiet', stationCount: 3 },
];

/** Bring the koi in line with the sessions: the ones already there stay where they are. */
export function sync(world: World, sources: readonly Source[]): World {
  const wanted = sources.length === 0 ? STRAYS : sources;
  const known = new Map(world.koi.map((k) => [k.id, k]));
  const koi = wanted.map((source) => {
    const was = known.get(source.id);
    if (was === undefined) return hatch(source, world.w, world.h);
    return { ...was, title: source.title, attention: source.attention, length: lengthFor(source.stationCount, world.w, world.h) };
  });
  return { ...world, koi };
}

/** The pond changed size: everything keeps its place in proportion. */
export function resize(world: World, w: number, h: number): World {
  if (world.w === w && world.h === h) return world;
  const sx = w / Math.max(1, world.w);
  const sy = h / Math.max(1, world.h);
  const koi = world.koi.map((k) => {
    const x = k.x * sx;
    const y = k.y * sy;
    return { ...k, x, y, spine: straightSpine(x, y, k.heading, k.length) };
  });
  return { ...world, w, h, koi, food: [], ripples: [] };
}

export function dropFood(world: World, x: number, y: number): World {
  const food = [...world.food, { x, y, born: world.t }].slice(-MAX_FOOD);
  return { ...world, food, ripples: [...world.ripples, { x, y, born: world.t, strength: 0.7 }] };
}

/** A fright: the koi nearby turn tail and dart. */
export function startle(world: World, x: number, y: number): World {
  const koi = world.koi.map((k) => {
    if (Math.hypot(k.x - x, k.y - y) > STARTLE_RANGE || k.attention === 'failed') return k;
    return { ...k, heading: Math.atan2(k.y - y, k.x - x) + (vary(k.seed, 9) - 0.5) * 0.8, burst: 1.1 };
  });
  return { ...world, koi, ripples: [...world.ripples, { x, y, born: world.t, strength: 1 }] };
}

function nearestFood(k: Koi, food: readonly Food[]): Food | null {
  let best: Food | null = null;
  let bestD = FOOD_RANGE;
  for (const f of food) {
    const d = Math.hypot(f.x - k.x, f.y - k.y);
    if (d < bestD) {
      best = f;
      bestD = d;
    }
  }
  return best;
}

/** How hard the walls push this koi back toward open water, as a heading and a strength. */
function wallPush(k: Koi, w: number, h: number): { angle: number; force: number } | null {
  const px = k.x < WALL_MARGIN ? WALL_MARGIN - k.x : k.x > w - WALL_MARGIN ? w - WALL_MARGIN - k.x : 0;
  const py = k.y < WALL_MARGIN ? WALL_MARGIN - k.y : k.y > h - WALL_MARGIN ? h - WALL_MARGIN - k.y : 0;
  if (px === 0 && py === 0) return null;
  return { angle: Math.atan2(py, px), force: clamp(Math.hypot(px, py) / WALL_MARGIN, 0, 1.5) };
}

function steer(k: Koi, world: World, t: number): { turn: number; goal: number } {
  const cruise = CRUISE[k.attention] * (0.85 + vary(k.seed, 5) * 0.3);
  // A lazy wander: two slow waves out of step, different for every koi.
  let turn = (Math.sin(t * 0.31 + k.seed * 61) + Math.sin(t * 0.13 + k.seed * 23) * 0.7) * 0.34;
  let goal = cruise;
  const toward = (x: number, y: number, gain: number): void => {
    turn += turnTo(k.heading, Math.atan2(y - k.y, x - k.x)) * gain;
  };
  const food = k.attention === 'failed' ? null : nearestFood(k, world.food);
  if (k.burst > 0) {
    goal = cruise + 190 * k.burst;
  } else if (food !== null) {
    toward(food.x, food.y, 2.4);
    goal = cruise * 1.6 + 26;
  } else if (k.attention === 'needs_you') {
    // Waiting on the owner: it idles near the top of the pond, where it will be seen.
    const ax = world.w * 0.5 + Math.cos(t * 0.11 + k.seed * 40) * world.w * 0.16;
    const ay = world.h * 0.3 + Math.sin(t * 0.17 + k.seed * 17) * world.h * 0.08;
    toward(ax, ay, 0.55 * clamp(Math.hypot(ax - k.x, ay - k.y) / 220, 0, 1));
  } else if (world.pointer !== null && k.attention !== 'failed') {
    const d = Math.hypot(world.pointer.x - k.x, world.pointer.y - k.y);
    if (d < POINTER_RANGE && d > POINTER_KEEP) toward(world.pointer.x, world.pointer.y, 0.6);
  }
  const wall = wallPush(k, world.w, world.h);
  if (wall !== null) turn += turnTo(k.heading, wall.angle) * wall.force * 2.2;
  for (const other of world.koi) {
    if (other === k) continue;
    const d = Math.hypot(other.x - k.x, other.y - k.y);
    const reach = (k.length + other.length) * 0.42;
    if (d > 0 && d < reach) turn += turnTo(k.heading, Math.atan2(k.y - other.y, k.x - other.x)) * (1 - d / reach) * 1.4;
  }
  return { turn: clamp(turn, -MAX_TURN, MAX_TURN), goal };
}

function trail(spine: readonly number[], x: number, y: number, length: number): number[] {
  const gap = length / (SEGMENTS - 1);
  const next = [x, y];
  for (let i = 1; i < SEGMENTS; i += 1) {
    const ax = next[(i - 1) * 2] as number;
    const ay = next[(i - 1) * 2 + 1] as number;
    const bx = spine[i * 2] ?? ax;
    const by = spine[i * 2 + 1] ?? ay;
    const d = Math.hypot(bx - ax, by - ay) || 1;
    next.push(ax + ((bx - ax) / d) * gap, ay + ((by - ay) / d) * gap);
  }
  return next;
}

function swim(k: Koi, world: World, t: number, dt: number): Koi {
  const { turn, goal } = steer(k, world, t);
  const heading = k.heading + turn * dt;
  const speed = k.speed + (goal - k.speed) * Math.min(1, dt * 1.6);
  const x = clamp(k.x + Math.cos(heading) * speed * dt, -k.length, world.w + k.length);
  const y = clamp(k.y + Math.sin(heading) * speed * dt, -k.length, world.h + k.length);
  return {
    ...k, x, y, heading, speed,
    phase: k.phase + dt * (1.6 + speed * 0.07),
    burst: Math.max(0, k.burst - dt),
    spine: trail(k.spine, x, y, k.length),
  };
}

/** Advance the pond by `dt` seconds (long gaps are taken as short ones, so a sleeping tab does not fling the fish). */
export function step(world: World, dt: number): World {
  const d = clamp(dt, 0, 0.1);
  const t = world.t + d;
  const koi = world.koi.map((k) => swim(k, world, t, d));
  const eaten = new Set<Food>();
  for (const k of koi) {
    for (const f of world.food) {
      if (!eaten.has(f) && k.attention !== 'failed' && Math.hypot(f.x - k.x, f.y - k.y) < Math.max(10, k.length * 0.12)) eaten.add(f);
    }
  }
  const food = world.food.filter((f) => !eaten.has(f) && t - f.born < FOOD_LIFE);
  const rings = [...eaten].map((f): Ripple => ({ x: f.x, y: f.y, born: t, strength: 0.4 }));
  const ripples = [...world.ripples, ...rings].filter((r) => t - r.born < RIPPLE_LIFE);
  return { ...world, t, koi, food, ripples };
}

/** The koi under a point, if any: the nearest whose body is within reach. */
export function koiAt(world: World, x: number, y: number): Koi | null {
  let best: Koi | null = null;
  let bestD = Infinity;
  for (const k of world.koi) {
    const reach = Math.max(14, k.length * 0.16);
    for (let i = 0; i < SEGMENTS - 2; i += 1) {
      const d = Math.hypot((k.spine[i * 2] ?? k.x) - x, (k.spine[i * 2 + 1] ?? k.y) - y);
      if (d < reach && d < bestD) {
        best = k;
        bestD = d;
      }
    }
  }
  return best;
}

/**
 * What changed on a Line between two layouts, for the three moments that
 * move: a station arriving, a station's glyph resolving into another, and the
 * owner catching up (the amber retreating before the seen marker).
 *
 * Nothing here runs on first sight or under reduced motion; the Line then
 * simply shows the new state.
 */
import { useEffect, useState } from 'react';
import { motionAllowed, useReducedMotion } from '../ui/motion';
import type { Glyph, LineLayout, PlacedStation } from './line-geometry';

export type Sweep = {
  /** Where the seen marker stood. */
  from: number;
  /** Just past the terminus, so the last station is wiped whole. */
  to: number;
  ms: number;
  /** Stations that were amber only because they were unseen. */
  stations: readonly PlacedStation[];
};

export type LineFx = {
  /** The station that has just been added at the end. */
  arrived: string | null;
  /** Stations whose glyph changed, with what they were. */
  resolved: ReadonlyMap<string, { glyph: Glyph; unseen: boolean }>;
  sweep: Sweep | null;
};

export const NO_FX: LineFx = { arrived: null, resolved: new Map(), sweep: null };

/** Past the last glyph's edge. */
const SWEEP_OVERRUN = 9;
export const SWEEP_FADE_MS = 120;
/** Long enough for the slowest moment (the longest sweep and its fade) to finish. */
const FX_LIFE_MS = 600;

/* State inks (working, needed, failed) do not change when a station is seen. */
const STATE_INKED: ReadonlySet<Glyph> = new Set<Glyph>(['ring', 'interchange', 'cross']);

/** Short hops are quicker; a whole row takes the full 300 ms. */
export function sweepMs(distance: number): number {
  return Math.round(Math.min(300, 180 + distance * 0.6));
}

function sweepBetween(prev: LineLayout, next: LineLayout): Sweep | null {
  const last = next.stations.at(-1);
  const sameStations = prev.stations.length === next.stations.length && prev.stations.at(-1)?.mark.uuid === last?.mark.uuid;
  if (!last || !sameStations || prev.firstUnseen < 0 || next.firstUnseen >= 0) return null;
  const before = prev.firstUnseen > 0 ? prev.stations[prev.firstUnseen - 1]?.x : prev.capX;
  const from = prev.markerX ?? before ?? prev.capX;
  const to = last.x + SWEEP_OVERRUN;
  return {
    from, to, ms: sweepMs(to - from),
    stations: prev.stations.filter((placed) => placed.unseen && !STATE_INKED.has(placed.glyph)),
  };
}

export function diffLayouts(prev: LineLayout, next: LineLayout): LineFx | null {
  // The stations were respaced (the line's room or its label step changed): nothing is where it was, so nothing plays.
  if (prev.pitch !== next.pitch) return null;
  const before = new Map(prev.stations.map((placed) => [placed.mark.uuid, placed]));
  const last = next.stations.at(-1);
  const arrived = last && !before.has(last.mark.uuid) ? last.mark.uuid : null;
  const resolved = new Map(next.stations.flatMap((placed) => {
    const was = before.get(placed.mark.uuid);
    return was && was.glyph !== placed.glyph ? [[placed.mark.uuid, { glyph: was.glyph, unseen: was.unseen }] as const] : [];
  }));
  const sweep = sweepBetween(prev, next);
  return arrived === null && resolved.size === 0 && sweep === null ? null : { arrived, resolved, sweep };
}

/**
 * Changes often land a few milliseconds apart (a turn finishes, then the open
 * session is marked seen), so a new moment joins the ones still playing
 * instead of cutting them off. A station that is still arriving is not swept:
 * the owner is watching it arrive, and it simply settles in the seen colour.
 */
function merge(playing: LineFx, next: LineFx): LineFx {
  const arrived = next.arrived ?? playing.arrived;
  return {
    arrived,
    // Nor does it dissolve from one glyph to another: it has not been seen as anything yet.
    resolved: new Map([...playing.resolved, ...next.resolved].filter(([uuid]) => uuid !== arrived)),
    sweep: arrived === null ? next.sweep ?? playing.sweep : null,
  };
}

/**
 * The layout each remembered line is showing right now. A Network row is a new
 * element when its session changes group, and that is exactly when its line
 * changes (read: ready to quiet; finished: working to ready), so the line that
 * replaces it picks up from what the old one was drawing.
 */
const showing = new Map<string, LineLayout>();

function useRemembered(layout: LineLayout, memory: string | undefined): void {
  useEffect(() => {
    if (memory !== undefined) showing.set(memory, layout);
  });
  useEffect(() => () => {
    if (memory !== undefined) showing.delete(memory);
  }, [memory]);
}

/**
 * The moment to play for this layout, if the layout before it differs in a way
 * that earns one. `memory` names the line across a remount (see `showing`);
 * without it, or on a true first sight, nothing plays.
 */
export function useLineFx(layout: LineLayout, memory?: string): { fx: LineFx; reduced: boolean } {
  const reduced = useReducedMotion();
  const [seen, setSeen] = useState(() => (memory !== undefined ? showing.get(memory) : undefined) ?? layout);
  useRemembered(layout, memory);
  const [fx, setFx] = useState(NO_FX);
  if (seen !== layout) {
    setSeen(layout);
    const next = motionAllowed() ? diffLayouts(seen, layout) : null;
    if (next) setFx(merge(fx, next));
  }
  useEffect(() => {
    if (fx === NO_FX) return;
    const timer = setTimeout(() => setFx(NO_FX), FX_LIFE_MS);
    return () => clearTimeout(timer);
  }, [fx]);
  return { fx: reduced ? NO_FX : fx, reduced };
}

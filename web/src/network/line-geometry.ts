/**
 * Where everything on a Line goes. Pure: marks in, coordinates out, so the
 * drawing (LineArt), the hit targets (Line) and the tests agree on one layout.
 */
import type { Attention, StationMark } from '@shared/schema';

export type LineSize = 'row' | 'full';

/** Distance between stations, by size. Order, not clock time, sets the spacing. */
export const PITCH: Record<LineSize, number> = { row: 28, full: 44 };
/** A row shows at most this many stations; older ones collapse into the origin count. */
export const ROW_MAX_STATIONS = 12;
/** Height of the drawn strip, and the y of the line within it. */
export const LINE_HEIGHT = 24;
export const LINE_Y = 12;
/** Fixed width of a station label at full size. Wider than the pitch, so labels alternate rows. */
export const LABEL_WIDTH = 80;
export const LABEL_ROW_HEIGHT = 16;
/** Room kept after the terminus for the running readout. */
export const READOUT_WIDTH = 104;

const EDGE = 2;
const COUNT_CHAR = 6.7;
const COUNT_GAP = 6;
const TERMINUS_ROOM = 12;

export type Glyph = 'disc' | 'ring' | 'interchange' | 'cross' | 'half' | 'square' | 'diamond';

/** Outer radius of each glyph, for the ring drawn round the station being read. */
export const GLYPH_RADIUS: Record<Glyph, number> = {
  disc: 4, ring: 5, interchange: 7, cross: 6, half: 4.5, square: 4.5, diamond: 5.5,
};

export type PlacedStation = {
  mark: StationMark;
  x: number;
  glyph: Glyph;
  unseen: boolean;
  terminal: boolean;
};

export type PlacedSegment = {
  key: string;
  /** Index (within the drawn stations) of the station this segment leads into. */
  to: number;
  x1: number;
  x2: number;
  unseen: boolean;
};

export type LineLayout = {
  width: number;
  pitch: number;
  /** Stations older than the first one drawn. */
  hidden: number;
  countWidth: number;
  capX: number;
  stations: PlacedStation[];
  segments: PlacedSegment[];
  /** x of the seen marker, or null when there is none to draw. */
  markerX: number | null;
  /** Index of the first unseen drawn station, or -1. */
  firstUnseen: number;
  readoutX: number;
  labelRows: 0 | 1 | 2;
};

export type LayoutInput = {
  marks: readonly StationMark[];
  total: number;
  attention: Attention;
  size: LineSize;
  running: boolean;
  labelled: boolean;
};

const OUTCOME_GLYPH: Record<StationMark['outcome'], Glyph> = {
  done: 'disc', running: 'ring', waiting: 'interchange', error: 'cross', interrupted: 'half',
};

/**
 * Shape for one station. A finished turn takes the shape of its kind; any other
 * outcome wins over kind. The terminal station also carries the session's state.
 */
export function glyphFor(mark: StationMark, terminal: boolean, attention: Attention): Glyph {
  if (terminal && attention === 'needs_you') return 'interchange';
  if (terminal && attention === 'failed') return 'cross';
  if (mark.outcome !== 'done') return OUTCOME_GLYPH[mark.outcome];
  if (terminal && attention === 'working') return 'ring';
  if (mark.kind === 'command') return 'square';
  if (mark.kind === 'canvas') return 'diamond';
  return 'disc';
}

/** The marks a line of this size draws. */
export function visibleMarks(marks: readonly StationMark[], size: LineSize): readonly StationMark[] {
  return size === 'row' ? marks.slice(-ROW_MAX_STATIONS) : marks;
}

function segmentsFor(xs: readonly number[], capX: number, firstUnseen: number, markerX: number | null): PlacedSegment[] {
  return xs.flatMap((x, i): PlacedSegment[] => {
    const from = i === 0 ? capX : (xs[i - 1] as number);
    const unseen = firstUnseen >= 0 && i >= firstUnseen;
    if (i === firstUnseen && markerX !== null) {
      return [
        { key: `${i}-seen`, to: i, x1: from, x2: markerX, unseen: false },
        { key: `${i}-unseen`, to: i, x1: markerX, x2: x, unseen: true },
      ];
    }
    return [{ key: String(i), to: i, x1: from, x2: x, unseen }];
  });
}

function tailRoom(input: LayoutInput, labelRows: number): number {
  if (input.running) return READOUT_WIDTH;
  return labelRows > 0 ? LABEL_WIDTH / 2 + EDGE : TERMINUS_ROOM;
}

export function layoutLine(input: LayoutInput): LineLayout {
  const { marks, total, attention, size } = input;
  const pitch = PITCH[size];
  const hidden = Math.max(0, total - marks.length);
  const countWidth = hidden > 0 ? Math.ceil((String(hidden).length + 1) * COUNT_CHAR) + COUNT_GAP : 0;
  const capX = EDGE + countWidth;
  const xs = marks.map((_, i) => capX + pitch * (i + 1));
  const firstUnseen = marks.findIndex((mark) => !mark.seen);
  const labelRows = size === 'full' && input.labelled ? (pitch < LABEL_WIDTH + 8 ? 2 : 1) : 0;

  // If the first drawn station is unseen and older ones are collapsed, the place the
  // owner left is somewhere off the origin: draw no marker rather than a wrong one.
  const markerKnown = firstUnseen > 0 || (firstUnseen === 0 && hidden === 0);
  const before = firstUnseen > 0 ? (xs[firstUnseen - 1] as number) : capX;
  const markerX = markerKnown ? (before + (xs[firstUnseen] as number)) / 2 : null;

  const stations = marks.map((mark, i): PlacedStation => {
    const terminal = i === marks.length - 1;
    return {
      mark,
      x: xs[i] as number,
      glyph: glyphFor(mark, terminal, attention),
      unseen: firstUnseen >= 0 && i >= firstUnseen,
      terminal,
    };
  });
  const lastX = xs.length > 0 ? (xs[xs.length - 1] as number) : capX;

  return {
    width: Math.ceil(lastX + tailRoom(input, labelRows)),
    pitch,
    hidden,
    countWidth,
    capX,
    stations,
    segments: segmentsFor(xs, capX, firstUnseen, markerX),
    markerX,
    firstUnseen,
    readoutX: lastX + 14,
    labelRows,
  };
}

/** `m:ss`, or `h:mm:ss` past the hour. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const s = String(seconds % 60).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${s}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${s}`;
}

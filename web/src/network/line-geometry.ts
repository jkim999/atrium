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
/** Width of a station label at full size when stations are packed. Wider than the pitch, so labels alternate rows. */
export const LABEL_WIDTH = 80;
/**
 * A labelled line spreads out while its stations still fit the room it has, so
 * the labels can be read: the widest spacing that fits is used, and only a long
 * session falls back to the packed pitch and scrolls. Steps, not a sliding
 * scale, so stations move at two known counts and never on every new turn.
 * `wrap` labels sit on one row and take two lines; the others alternate rows.
 */
export const LABEL_STEPS: readonly { pitch: number; labelWidth: number; wrap: boolean }[] = [
  { pitch: 132, labelWidth: 124, wrap: true },
  { pitch: 66, labelWidth: 124, wrap: false },
  { pitch: PITCH.full, labelWidth: LABEL_WIDTH, wrap: false },
];
export const LABEL_ROW_HEIGHT = 16;
/** Room kept after the terminus for the running readout. */
export const READOUT_WIDTH: Record<LineSize, number> = { row: 84, full: 120 };

const EDGE = 2;
const COUNT_CHAR = 6.7;
const COUNT_GAP = 6;
/** Rows keep room for a three-digit count whether or not they show one, so every origin lines up. */
const ROW_COUNT_CHARS = 4;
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
  /** Width of each label, and whether it wraps onto the second row instead of alternating rows. */
  labelWidth: number;
  labelWrap: boolean;
};

export type LayoutInput = {
  marks: readonly StationMark[];
  total: number;
  attention: Attention;
  size: LineSize;
  running: boolean;
  labelled: boolean;
  /** Width the line has to draw in, when known (full size). Without it the packed pitch is used. */
  room?: number;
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

function tailRoom(input: LayoutInput, labelWidth: number): number {
  if (input.running) return READOUT_WIDTH[input.size];
  return labelWidth > 0 ? labelWidth / 2 + EDGE : TERMINUS_ROOM;
}

const PACKED = LABEL_STEPS[LABEL_STEPS.length - 1] as (typeof LABEL_STEPS)[number];

/** The widest label step whose whole line fits `room`; the packed one when none does or the room is unknown. */
function labelStep(input: LayoutInput, capX: number): (typeof LABEL_STEPS)[number] {
  const { room } = input;
  if (room === undefined || room <= 0) return PACKED;
  const fits = (step: (typeof LABEL_STEPS)[number]) =>
    capX + step.pitch * input.marks.length + tailRoom(input, step.labelWidth) <= room;
  return LABEL_STEPS.find(fits) ?? PACKED;
}

export function layoutLine(input: LayoutInput): LineLayout {
  const { marks, total, attention, size } = input;
  const hidden = Math.max(0, total - marks.length);
  const countChars = size === 'row' ? Math.max(ROW_COUNT_CHARS, String(hidden).length + 1) : hidden > 0 ? String(hidden).length + 1 : 0;
  const countWidth = countChars > 0 ? Math.ceil(countChars * COUNT_CHAR) + COUNT_GAP : 0;
  const capX = EDGE + countWidth;
  const labelled = size === 'full' && input.labelled;
  const step = labelled ? labelStep(input, capX) : null;
  const pitch = step?.pitch ?? PITCH[size];
  const xs = marks.map((_, i) => capX + pitch * (i + 1));
  const firstUnseen = marks.findIndex((mark) => !mark.seen);
  // Two rows of height whichever step is in use, so the header never changes height as a session grows.
  const labelRows = labelled ? 2 : 0;
  const labelWidth = step?.labelWidth ?? 0;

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
    width: Math.ceil(lastX + tailRoom(input, labelWidth)),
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
    labelWidth,
    labelWrap: step?.wrap ?? false,
  };
}

/** `m:ss`; past the hour seconds stop mattering, so `1h 02m`. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** The widest a row line can be: twelve stations, a three-digit origin count, a running readout. */
export const ROW_LINE_MAX_WIDTH = layoutLine({
  marks: Array.from({ length: ROW_MAX_STATIONS }, (_, index) => ({
    uuid: String(index), index, outcome: 'done' as const, seen: true, kind: 'prompt' as const,
  })),
  total: ROW_MAX_STATIONS + 999,
  attention: 'working',
  size: 'row',
  running: true,
  labelled: false,
}).width;

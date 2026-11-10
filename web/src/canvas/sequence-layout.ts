import type { SequenceSpec } from '@shared/schema';

export const GUTTER = 44;
export const MIN_PITCH = 160;
export const MAX_PITCH = 260;
export const ROW_MIN = 40;
export const LOOP_W = 28;
export const LOOP_H = 22;
const CHAR_W = 6.6; // mono at --fs-xs
const LINE_H = 14;
const NOTE_H = 13;
const MAX_LINES = 2;

export type Wrapped = { lines: string[]; truncated: boolean };

/** Greedy word wrap to at most two lines; the last line ends in an ellipsis when text is cut. */
export function wrapLabel(text: string, maxChars: number): Wrapped {
  const width = Math.max(8, Math.floor(maxChars));
  const chunks = text.split(/\s+/).filter(Boolean).flatMap((w) => {
    const parts: string[] = [];
    for (let i = 0; i < w.length; i += width) parts.push(w.slice(i, i + width));
    return parts;
  });
  const lines: string[] = [];
  let line = '';
  let used = 0;
  for (const chunk of chunks) {
    if (line && line.length + 1 + chunk.length > width) {
      if (lines.length === MAX_LINES - 1) break;
      lines.push(line);
      line = chunk;
    } else {
      line = line ? `${line} ${chunk}` : chunk;
    }
    used += 1;
  }
  lines.push(line);
  const truncated = used < chunks.length;
  if (truncated) {
    const last = lines[lines.length - 1]!;
    lines[lines.length - 1] = `${last.slice(0, Math.max(1, width - 1)).trimEnd()}…`;
  }
  return { lines, truncated };
}

type Step = SequenceSpec['steps'][number];

export type StepLayout = {
  step: Step;
  index: number;
  top: number;
  height: number;
  x1: number;
  x2: number;
  /** y of the arrow (for a self-call, of its top edge). */
  y: number;
  self: boolean;
  /** +1 draws a self-call's loop to the right, -1 to the left. */
  side: 1 | -1;
  label: Wrapped;
  note: Wrapped | null;
  labelX: number;
  anchor: 'middle' | 'start' | 'end';
};

export type SequenceLayout = { pitch: number; width: number; height: number; xs: number[]; rows: StepLayout[] };

export function pitchFor(containerWidth: number, count: number): number {
  if (count === 0) return MIN_PITCH;
  return Math.min(MAX_PITCH, Math.max(MIN_PITCH, (containerWidth - GUTTER) / count));
}

export function layoutSequence(spec: SequenceSpec, containerWidth: number): SequenceLayout {
  const n = spec.participants.length;
  const pitch = pitchFor(containerWidth, n);
  const xs = spec.participants.map((_, i) => GUTTER + pitch * (i + 0.5));
  const xOf = new Map(spec.participants.map((p, i) => [p.id, xs[i]!]));
  const width = Math.max(containerWidth, GUTTER + pitch * n);
  let top = 8;
  const rows = spec.steps.map((step, index): StepLayout => {
    const x1 = xOf.get(step.from) ?? 0;
    const x2 = xOf.get(step.to) ?? 0;
    const self = step.from === step.to;
    const side: 1 | -1 = self && x1 > width - pitch ? -1 : 1;
    const span = self ? Math.min(220, side === 1 ? width - x1 - LOOP_W - 16 : x1 - GUTTER - LOOP_W - 16) : Math.abs(x2 - x1) - 14;
    const chars = Math.max(8, span / CHAR_W);
    const label = wrapLabel(step.label, chars);
    const note = step.note ? wrapLabel(step.note, chars) : null;
    const y = top + 6 + LINE_H * label.lines.length + 8;
    const below = y + (self ? LOOP_H : 0) + 8 + (note ? note.lines.length * NOTE_H : 0);
    const height = Math.max(ROW_MIN, below - top + (note ? 4 : 0));
    const row: StepLayout = {
      step, index, top, height, x1, x2, y, self, side, label, note,
      labelX: self ? x1 + side * (LOOP_W + 8) : (x1 + x2) / 2,
      anchor: self ? (side === 1 ? 'start' : 'end') : 'middle',
    };
    top += height;
    return row;
  });
  return { pitch, width, height: top + 16, xs, rows };
}

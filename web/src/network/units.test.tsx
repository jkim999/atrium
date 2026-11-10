import { describe, expect, it } from 'vitest';
import { formatAge } from './age';
import { ROW_LINE_MAX_WIDTH, formatElapsed, layoutLine } from './line-geometry';
import { activityParts } from './StationTip';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('formatAge', () => {
  const now = new Date(2026, 10, 10, 12, 0, 0).getTime();
  it('steps from now through minutes, hours and days to a short date', () => {
    expect(formatAge(now - 59_000, now)).toBe('now');
    expect(formatAge(now + 5_000, now)).toBe('now');
    expect(formatAge(now - 5 * MIN, now)).toBe('5m');
    expect(formatAge(now - 3 * HOUR, now)).toBe('3h');
    expect(formatAge(now - 2 * DAY, now)).toBe('2d');
    expect(formatAge(now - 8 * DAY, now)).toMatch(/2/);
    expect(formatAge(now - 8 * DAY, now)).not.toMatch(/2026/);
    expect(formatAge(now - 400 * DAY, now)).toMatch(/2025/);
  });
});

describe('formatElapsed', () => {
  it('shows m:ss, then hours and minutes', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(-500)).toBe('0:00');
    expect(formatElapsed(65_000)).toBe('1:05');
    expect(formatElapsed(59 * MIN + 59_000)).toBe('59:59');
    expect(formatElapsed(HOUR + 2 * MIN + 5_000)).toBe('1h 02m');
  });
});

describe('layoutLine', () => {
  const mark = (index: number, seen: boolean) => ({ uuid: `m${index}`, index, outcome: 'done' as const, seen, kind: 'prompt' as const });
  const base = { attention: 'quiet' as const, running: false, labelled: false };

  it('spaces stations by the pitch of the size', () => {
    const marks = [mark(0, true), mark(1, true), mark(2, true)];
    const row = layoutLine({ ...base, marks, total: 3, size: 'row' });
    const full = layoutLine({ ...base, marks, total: 3, size: 'full' });
    expect((row.stations[1]?.x ?? 0) - (row.stations[0]?.x ?? 0)).toBe(28);
    expect((full.stations[1]?.x ?? 0) - (full.stations[0]?.x ?? 0)).toBe(44);
  });

  it('a labelled line spreads out while it fits its room; a long one keeps readable labels and overflows', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => mark(i, true));
    const at = (n: number, room?: number) => layoutLine({ ...base, labelled: true, marks: many(n), total: n, size: 'full', room });
    expect(at(4, 840)).toMatchObject({ pitch: 132, labelWidth: 124, labelWrap: true });
    expect(at(9, 840)).toMatchObject({ pitch: 66, labelWidth: 124, labelWrap: false });
    expect(at(30, 840)).toMatchObject({ pitch: 66, labelWidth: 124, labelWrap: false });
    expect(at(30, 840).width).toBeGreaterThan(840);
    expect(at(4)).toMatchObject({ pitch: 66, labelWidth: 124 });
    expect(at(4, 840).width).toBeLessThanOrEqual(840);
    // The header keeps one height whichever step is in use.
    expect(new Set([at(4, 840), at(9, 840), at(30, 840)].map((layout) => layout.labelRows))).toEqual(new Set([2]));
  });

  it('a row never spreads, whatever room is named', () => {
    const layout = layoutLine({ ...base, marks: [mark(0, true), mark(1, true)], total: 2, size: 'row', room: 2000 });
    expect(layout).toMatchObject({ pitch: 28, labelRows: 0, labelWidth: 0 });
  });

  it('puts every row origin at the same x, with or without a count', () => {
    const marks = [mark(8, true)];
    expect(layoutLine({ ...base, marks, total: 9, size: 'row' }).capX)
      .toBe(layoutLine({ ...base, marks: [mark(0, true)], total: 1, size: 'row' }).capX);
  });

  it('splits the segment at the seen marker, midway before the first unseen station', () => {
    const layout = layoutLine({ ...base, marks: [mark(0, true), mark(1, false)], total: 2, size: 'row' });
    const [a, b] = layout.stations;
    expect(layout.markerX).toBe(((a?.x ?? 0) + (b?.x ?? 0)) / 2);
    expect(layout.segments.map((s) => s.unseen)).toEqual([false, false, true]);
  });

  it('draws no marker when the place the owner left is collapsed into the origin', () => {
    const layout = layoutLine({ ...base, marks: [mark(5, false), mark(6, false)], total: 7, size: 'row' });
    expect(layout.markerX).toBeNull();
    expect(layout.segments.every((s) => s.unseen)).toBe(true);
  });

  it('never lays a row out wider than the column reserved for it', () => {
    const marks = Array.from({ length: 12 }, (_, i) => mark(i + 500, false));
    expect(layoutLine({ ...base, marks, total: 512, size: 'row', running: true }).width).toBeLessThanOrEqual(ROW_LINE_MAX_WIDTH);
  });
});

describe('activityParts', () => {
  it('names only what happened, singular or plural', () => {
    expect(activityParts({ edits: 1, reads: 0, commands: 2, searches: 0, agents: 0, errors: 1 })).toEqual(['1 edit', '2 commands', '1 error']);
    expect(activityParts({ edits: 0, reads: 0, commands: 0, searches: 0, agents: 0, errors: 0 })).toEqual([]);
  });
});

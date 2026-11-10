import { describe, expect, it } from 'vitest';
import { type Placed, planMoves } from './RowFlow';

const at = (top: number, attention = 'working'): Placed => ({ top, height: 56, attention });
const VIEW = { top: 48, bottom: 900 };

describe('planMoves', () => {
  it('moves a row from where it was drawn to where it now is, and leaves still rows alone', () => {
    const before = new Map([['s:a', at(100)], ['s:b', at(156)], ['s:c', at(212)]]);
    const after = new Map([['s:a', at(156)], ['s:b', at(100)], ['s:c', at(212.4)]]);
    expect(planMoves(before, after, VIEW)).toEqual([
      { key: 's:a', dy: -56, lead: false, flag: false },
      { key: 's:b', dy: 56, lead: false, flag: false },
    ]);
  });

  it('does not animate a row that was not there before', () => {
    const moves = planMoves(new Map([['s:a', at(100)]]), new Map([['s:a', at(156)], ['s:new', at(100)]]), VIEW);
    expect(moves.map((move) => move.key)).toEqual(['s:a']);
  });

  it('skips rows that start and end off screen, but keeps one that crosses into view', () => {
    const before = new Map([['s:far', at(2000)], ['s:in', at(1400)], ['s:above', at(-400)]]);
    const after = new Map([['s:far', at(2056)], ['s:in', at(300)], ['s:above', at(-344)]]);
    expect(planMoves(before, after, VIEW).map((move) => move.key)).toEqual(['s:in']);
  });

  it('leads with the row that changed group, and flags it once when it now needs the owner', () => {
    const before = new Map([['s:a', at(400, 'working')], ['s:b', at(100, 'needs_you')]]);
    const after = new Map([['s:a', at(100, 'needs_you')], ['s:b', at(156, 'needs_you')]]);
    expect(planMoves(before, after, VIEW)).toEqual([
      { key: 's:a', dy: 300, lead: true, flag: true },
      { key: 's:b', dy: -56, lead: false, flag: false },
    ]);
  });

  it('flags a row that needs the owner even when it did not move', () => {
    const before = new Map([['s:a', at(100, 'working')]]);
    const after = new Map([['s:a', at(100, 'needs_you')]]);
    expect(planMoves(before, after, VIEW)).toEqual([{ key: 's:a', dy: 0, lead: true, flag: true }]);
  });
});

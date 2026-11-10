/**
 * The two things that move in the conversation. New blocks in the turn being
 * written enter softly (the stylesheet does it, once `useLive` says the first
 * paint is over). And when a card is answered and shrinks to its one-line
 * record, the conversation above it settles down onto the record instead of
 * jumping. Streaming text is never animated.
 */
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DUR, EASE_OUT, cancel, liveOffset, play } from '../ui/motion';

/** False for the first paint, so what is already there when the session opens does not animate in. */
export function useLive(): boolean {
  const [live, setLive] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setLive(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return live;
}

const SETTLE_ID = 'conversation-settle';

/**
 * A card that is answered becomes one line, the scroll area gets shorter, and
 * a view pinned to the bottom drops by the difference in a single frame. This
 * plays that drop: the column starts where it was drawn and eases down, so the
 * record is first seen where the card's heading was and the space under it
 * closes. A transform on one element; the layout has already changed.
 *
 * Call it after the hook that pins the scroll position, so it reads the result.
 */
export function useSettleOnCollapse(
  scroller: RefObject<HTMLElement | null>, column: RefObject<HTMLElement | null>, settled: number,
): void {
  const last = useRef({ settled, top: 0 });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      last.current = { ...last.current, top: el.scrollTop };
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [scroller]);

  useLayoutEffect(() => {
    const el = scroller.current;
    const col = column.current;
    if (!el || !col) return;
    const was = last.current;
    const drop = was.top - el.scrollTop;
    last.current = { settled, top: el.scrollTop };
    if (settled <= was.settled || drop < 1) return;
    // A second card answered while the first is still settling: carry on from where the column is.
    const from = liveOffset(col).y - drop;
    cancel(col, SETTLE_ID);
    play(col, [{ transform: `translateY(${from}px)` }, { transform: 'none' }], {
      id: SETTLE_ID, duration: DUR.base, easing: EASE_OUT,
    });
  });
}

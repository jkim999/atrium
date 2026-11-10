/**
 * Rows and group headings glide to their new places when the Network's order
 * or grouping changes under the owner, so a session is seen going where it
 * went instead of the list reshuffling. A row that has just come to need the
 * owner gets one amber rule drawn under it, once.
 *
 * It is a measured move (first, last, invert, play): positions are read just
 * before React commits (including any move still in flight, so a retargeted
 * row carries on from where it is), read again after, and the difference is
 * played as a transform on the compositor. Layout itself is never animated.
 */
import { Component, type ReactNode, createRef } from 'react';
import './row-flow.css';
import { DUR, EASE_GLIDE, EASE_OUT, cancel, motionAllowed, play } from '../ui/motion';

export type Placed = { top: number; height: number; attention: string | undefined };
export type Move = { key: string; dy: number; /** Changed group: drawn over the rows it passes. */ lead: boolean; flag: boolean };
type View = { top: number; bottom: number };

const MOVE_ID = 'row-flow';
const FLAG_ID = 'row-flag';
const FLAG_MS = 900;
const ITEMS = '[data-session], [data-group]';

const keyOf = (el: HTMLElement): string => (el.dataset.session !== undefined ? `s:${el.dataset.session}` : `g:${el.dataset.group}`);
const visible = (p: Placed, view: View): boolean => p.top < view.bottom && p.top + p.height > view.top;

/** Which elements to move and by how much. Pure, so the rules can be tested without a layout engine. */
export function planMoves(before: ReadonlyMap<string, Placed>, after: ReadonlyMap<string, Placed>, view: View): Move[] {
  return [...after].flatMap(([key, now]): Move[] => {
    const was = before.get(key);
    if (!was) return [];
    const regrouped = key.startsWith('s:') && was.attention !== now.attention;
    const flag = regrouped && now.attention === 'needs_you' && visible(now, view);
    const delta = was.top - now.top;
    const dy = Math.abs(delta) >= 1 && (visible(was, view) || visible(now, view)) ? delta : 0;
    return dy === 0 && !flag ? [] : [{ key, dy, lead: regrouped, flag }];
  });
}

function measure(root: HTMLElement): Map<string, Placed> {
  return new Map([...root.querySelectorAll<HTMLElement>(ITEMS)].map((el) => {
    const { top, height } = el.getBoundingClientRect();
    return [keyOf(el), { top, height, attention: el.dataset.attention }];
  }));
}

function glide(el: HTMLElement, move: Move): void {
  if (move.dy === 0) return;
  if (move.lead) el.dataset.moving = 'lead';
  const animation = play(el, [{ transform: `translateY(${move.dy}px)` }, { transform: 'none' }], {
    id: MOVE_ID, duration: DUR.move, easing: EASE_GLIDE,
  });
  // A cancelled move reports late, after the move that replaced it has begun: only the last one clears the mark.
  const settle = () => {
    if (!el.getAnimations().some((other) => other.id === MOVE_ID && other !== animation)) delete el.dataset.moving;
  };
  if (animation) animation.onfinish = animation.oncancel = settle;
  else settle();
}

/** One amber rule drawn under the row from the left, held a moment, then let go. */
function flag(row: HTMLElement): void {
  const rule = row.querySelector<HTMLElement>('[data-row-flag]');
  if (!rule) return;
  cancel(rule, FLAG_ID);
  play(rule, [
    { opacity: 1, transform: 'scaleX(0)', easing: EASE_OUT },
    { opacity: 1, transform: 'scaleX(1)', offset: 0.35 },
    { opacity: 1, transform: 'scaleX(1)', offset: 0.65, easing: 'ease' },
    { opacity: 0, transform: 'scaleX(1)' },
  ], { id: FLAG_ID, duration: FLAG_MS });
}

export type RowFlowProps = {
  /** Changes whenever the order or grouping of rows changes. */
  order: string;
  /** False while the list is changing because the owner is filtering it. */
  enabled: boolean;
  children: ReactNode;
};

export class RowFlow extends Component<RowFlowProps> {
  private readonly root = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(prev: RowFlowProps): Map<string, Placed> | null {
    const root = this.root.current;
    if (!root || prev.order === this.props.order || !this.props.enabled || !prev.enabled || !motionAllowed()) return null;
    return measure(root);
  }

  override componentDidUpdate(_props: RowFlowProps, _state: unknown, before: Map<string, Placed> | null): void {
    const root = this.root.current;
    if (!root || !before) return;
    const elements = new Map([...root.querySelectorAll<HTMLElement>(ITEMS)].map((el) => [keyOf(el), el]));
    // Stop what is in flight, then read every resting place in one pass, then start: no layout between writes.
    for (const el of elements.values()) cancel(el, MOVE_ID);
    const view = root.parentElement?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    for (const move of planMoves(before, measure(root), view)) {
      const el = elements.get(move.key);
      if (!el) continue;
      glide(el, move);
      if (move.flag) flag(el);
    }
  }

  override render(): ReactNode {
    return <div className="row-flow" ref={this.root}>{this.props.children}</div>;
  }
}

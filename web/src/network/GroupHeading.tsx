import type { Attention } from '@shared/schema';
import type { ReactNode } from 'react';
import { StateMark } from '../ui/StateMark';

/** Group names on the Network, in the owner's terms. */
export const GROUP_LABELS: Record<Attention, string> = {
  needs_you: 'Needs you',
  failed: 'Stopped',
  working: 'Working',
  ready: 'Ready for you',
  quiet: 'Quiet',
};

export type GroupHeadingProps = {
  id: string;
  attention: Attention;
  count: number;
  /** A control for the whole group, set at the end of the bar (outside the heading's own text). */
  action?: ReactNode;
};

/** Small, sticky, and carrying the group's state mark and count. */
export function GroupHeading({ id, attention, count, action }: GroupHeadingProps) {
  return (
    <div className="group-heading" data-group={attention}>
      <h2 id={id} className="group-heading__title">
        <StateMark attention={attention} size="sm" decorative />
        {GROUP_LABELS[attention]}
        <span className="group-heading__count num">
          {count}
          <span className="visually-hidden">{count === 1 ? ' session' : ' sessions'}</span>
        </span>
      </h2>
      {action !== undefined && <span className="group-heading__action">{action}</span>}
    </div>
  );
}

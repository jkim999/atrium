import type { Attention } from '@shared/schema';
import { StateMark } from '../ui/StateMark';

/** Group names on the Network, in the owner's terms. */
export const GROUP_LABELS: Record<Attention, string> = {
  needs_you: 'Needs you',
  failed: 'Stopped',
  working: 'Working',
  ready: 'Ready for you',
  quiet: 'Quiet',
};

export type GroupHeadingProps = { id: string; attention: Attention; count: number };

/** Small, sticky, and carrying the group's state mark and count. */
export function GroupHeading({ id, attention, count }: GroupHeadingProps) {
  return (
    <h2 id={id} className="group-heading" data-group={attention}>
      <StateMark attention={attention} size="sm" decorative />
      {GROUP_LABELS[attention]}
      <span className="group-heading__count num">
        {count}
        <span className="visually-hidden">{count === 1 ? ' session' : ' sessions'}</span>
      </span>
    </h2>
  );
}

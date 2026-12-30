import type { SessionEntry } from '@shared/schema';
import { useOpenSession } from '../state/open-session';
import { Stamp } from './Stamp';
import { useNow } from './format';
import { verbFor, visibleStep, workingParts } from './working';
import './working.css';

export type WorkingLineProps = { entry: SessionEntry };

function Working({ entry }: WorkingLineProps) {
  const now = useNow(1000);
  const activity = useOpenSession((state) => state.activity);
  // A string that stays the same from one streamed delta to the next.
  const step = useOpenSession((state) => visibleStep(state.items));
  const began = activity?.startedAt ?? entry.running?.startedAt ?? 0;
  return (
    <div className="ses-working">
      <span className="ses-working__track" aria-hidden="true"><span className="ses-working__train" /></span>
      <span className="ses-working__verb">{`${verbFor(`${entry.id}:${began}`)}…`}</span>
      <Stamp className="ses-working__facts truncate" parts={workingParts({ entry, activity, step, now })} />
    </div>
  );
}

/**
 * The one place that says whether Claude is still going. It sits above the message field, so it is
 * in view wherever the conversation is scrolled; its row is kept when idle, so nothing moves.
 */
export function WorkingLine({ entry }: WorkingLineProps) {
  const working = entry.running !== undefined;
  return (
    <div className="ses-working-slot">
      {/* Always here, so a change of its words is announced; the ticking line beside it is not. */}
      <span className="visually-hidden" role="status">{working ? 'Claude is working' : ''}</span>
      {working && <Working entry={entry} />}
    </div>
  );
}

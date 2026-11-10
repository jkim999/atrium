import type { Brief, PermissionDecision, PermissionRequest, SessionEntry, TimelineItem } from '@shared/schema';
import { Button } from '../ui/Button';
import { withCode } from '../ui/with-code';
import { QuestionCard } from './QuestionCard';
import { type Asked, questionsOf } from './question';

export type BriefWaitingProps = {
  entry: SessionEntry;
  brief: Brief;
  /** The `AskUserQuestion` call the conversation is left waiting on, when it is loaded (`waitingQuestion`). */
  asked: Extract<TimelineItem, { type: 'tool' }> | null;
  /** The requests of this visit that still wait on the owner. */
  open: readonly PermissionRequest[];
  onDecide: (requestId: string, decision: PermissionDecision) => Promise<void>;
  /** Move to the card in the conversation. */
  onGoToCard: () => void;
};

/** Where an unanswered question is waiting, said for the session as it is now. */
function whereWaiting(entry: SessionEntry): string {
  if (entry.live === 'external') return 'Waiting in the terminal';
  if (entry.live === 'none') return 'Left waiting on a question';
  return 'Waiting on you';
}

function AskedList({ asked }: { asked: readonly Asked[] }) {
  return (
    <dl className="ses-brief-ask__list">
      {asked.map((one) => (
        <div key={one.question} className="ses-brief-ask__item">
          <dt className="ses-brief-ask__question">{one.question}</dt>
          {one.options.map((option) => (
            <dd key={option.label} className="ses-brief-ask__option">
              <span className="ses-brief-ask__label">{option.label}</span>
              {option.description && <span className="ses-brief-ask__detail">{option.description}</span>}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

/**
 * The top of the Brief while the session waits on the owner: "what does it
 * need from me", answered where they look first. A question Atrium holds is
 * the same card as in the conversation (answer either; the draft is shared).
 * A question waiting elsewhere is shown with its options, read-only. Any other
 * request is named, with the way to its card.
 */
export function BriefWaiting({ entry, brief, asked: call, open, onDecide, onGoToCard }: BriefWaitingProps) {
  const question = open.find((request) => request.kind === 'question');
  if (question) {
    return (
      <div className="ses-brief-ask" data-answerable>
        <QuestionCard request={question} onDecide={(decision) => onDecide(question.id, decision)} takeFocus={false} />
      </div>
    );
  }
  if (!brief.pending) {
    // No request is open, but the summary says the work is stopped on the owner.
    if (entry.attention !== 'needs_you' || entry.standingSource !== 'summary') return null;
    return (
      <div className="ses-brief__waiting ses-brief__waiting--here">
        <p className="ses-brief-ask__where">Waiting on you</p>
        <p className="ses-brief__request">{withCode(entry.standing)}</p>
      </div>
    );
  }
  if (open.length > 0) {
    return (
      <div className="ses-brief__waiting ses-brief__waiting--here">
        <p className="ses-brief-ask__where">Waiting on you</p>
        <p className="ses-brief__request">{withCode(brief.pending.text)}</p>
        <Button size="sm" onClick={onGoToCard}>Go to the request</Button>
      </div>
    );
  }
  const asked = brief.pending.kind === 'question' ? questionsOf(call?.input) : [];
  if (asked.length === 0) return <p className="ses-brief__waiting">{whereWaiting(entry)}: {withCode(brief.pending.text)}</p>;
  return (
    <section className="ses-brief-ask" aria-label="Claude's question">
      <p className="ses-brief-ask__where">{whereWaiting(entry)}</p>
      <AskedList asked={asked} />
      <p className="ses-brief__quiet">
        {entry.live === 'external' ? 'Answer it in the terminal that is running this session.' : 'Continue the session here to answer it.'}
      </p>
    </section>
  );
}

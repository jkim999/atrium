import type { Brief, PermissionDecision, PermissionRequest, SessionEntry, TimelineItem } from '@shared/schema';
import { useState } from 'react';
import { errorMessage } from '../api/client';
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
  /** Reply to a question no card holds any more: continues the session here if it is not running, then sends the text. */
  onAnswer: (text: string) => Promise<void>;
};

/** The reply sent for a chosen option: the question goes with it, since the call it answers was cut off. */
export function answerText(question: string, label: string): string {
  return `Answer to "${question}": ${label}`;
}

/** One question with single-choice options can be answered by choosing; anything else is typed. */
function choosable(asked: readonly Asked[]): Asked | null {
  const [only, ...rest] = asked;
  return only && rest.length === 0 && !only.multiSelect && only.options.length > 0 ? only : null;
}

type AskedChoiceProps = { asked: Asked; onAnswer: (text: string) => Promise<void> };

/** The options as buttons: choosing one is the reply. */
function AskedChoice({ asked, onAnswer }: AskedChoiceProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const choose = (label: string) => {
    if (busy !== null) return;
    setBusy(label);
    setError(null);
    onAnswer(answerText(asked.question, label))
      .catch((cause: unknown) => setError(`${errorMessage(cause)} Your answer was not sent; try again.`))
      .finally(() => setBusy(null));
  };
  return (
    <div className="ses-brief-ask__item">
      <p className="ses-brief-ask__question">{asked.question}</p>
      <ul className="ses-brief-ask__choices" aria-label="Answers">
        {asked.options.map((option) => (
          <li key={option.label}>
            <button type="button" className="ses-brief-ask__choice" disabled={busy !== null} aria-busy={busy === option.label || undefined} onClick={() => choose(option.label)}>
              <span className="ses-brief-ask__label">{option.label}</span>
              {option.description && <span className="ses-brief-ask__detail">{option.description}</span>}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="ses-brief__error" role="alert">{error}</p>}
    </div>
  );
}

/** How a question no card holds gets answered, said for where the session is. */
function howToAnswer(entry: SessionEntry, canChoose: boolean): string {
  if (entry.live === 'external') return 'Answer it in the terminal that is running this session.';
  const typed = entry.live === 'none' ? 'continue the session here and type your answer' : 'type your answer in the message field';
  if (!canChoose) return `${typed[0]?.toUpperCase()}${typed.slice(1)}.`;
  return entry.live === 'none'
    ? 'Choosing one continues the session here and sends it as your reply. Or continue it and type your own.'
    : 'Choosing one sends it as your reply. Or type your own in the message field.';
}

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
export function BriefWaiting({ entry, brief, asked: call, open, onDecide, onGoToCard, onAnswer }: BriefWaitingProps) {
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
  const choice = entry.live === 'external' ? null : choosable(asked);
  return (
    <section className="ses-brief-ask" aria-label="Claude's question">
      <p className="ses-brief-ask__where">{whereWaiting(entry)}</p>
      {choice ? <AskedChoice asked={choice} onAnswer={onAnswer} /> : <AskedList asked={asked} />}
      <p className="ses-brief__quiet">{howToAnswer(entry, choice !== null)}</p>
    </section>
  );
}

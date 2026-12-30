import type { PermissionRequest } from '@shared/schema';
import { useId } from 'react';
import { Button } from '../ui/Button';
import { type CardProps, CardShell, useDecision } from './CardShell';
import { type AnswerDraft as Answer, EMPTY_ANSWER as EMPTY, useAnswerDrafts } from './question-drafts';

type Question = NonNullable<PermissionRequest['questions']>[number];

/** The reply the SDK expects: chosen labels (and any typed answer) joined with ", ". */
function answerText(answer: Answer): string {
  const typed = answer.other ? answer.otherText.trim() : '';
  return [...answer.picked, ...(typed ? [typed] : [])].join(', ');
}

function toggle(answer: Answer, label: string, multi: boolean): Answer {
  if (!multi) return { ...answer, picked: [label], other: false };
  const picked = answer.picked.includes(label) ? answer.picked.filter((l) => l !== label) : [...answer.picked, label];
  return { ...answer, picked };
}

type FieldProps = { question: Question; answer: Answer; onChange: (answer: Answer) => void; disabled: boolean };

function QuestionField({ question, answer, onChange, disabled }: FieldProps) {
  const name = useId();
  const type = question.multiSelect ? 'checkbox' : 'radio';
  const pickOther = () =>
    onChange(question.multiSelect ? { ...answer, other: !answer.other } : { ...answer, picked: [], other: true });
  return (
    <fieldset className="ses-question" disabled={disabled}>
      <legend className="ses-question__legend">
        {question.header && <span className="ses-question__header">{question.header}</span>}
        {question.question}
      </legend>
      {question.options.map((option) => (
        <label key={option.label} className="ses-choice">
          <input
            type={type}
            name={name}
            aria-label={option.label}
            checked={answer.picked.includes(option.label)}
            onChange={() => onChange(toggle(answer, option.label, question.multiSelect))}
          />
          <span className="ses-choice__label">{option.label}</span>
          {option.description && <span className="ses-choice__detail">{option.description}</span>}
        </label>
      ))}
      <label className="ses-choice">
        <input type={type} name={name} aria-label="Other" checked={answer.other} onChange={pickOther} />
        <span className="ses-choice__label">Other</span>
        <input
          className="ses-field ses-choice__other"
          type="text"
          aria-label="Other answer"
          placeholder="Type your own answer"
          value={answer.otherText}
          onFocus={() => !answer.other && pickOther()}
          onChange={(event) => onChange({ ...answer, otherText: event.target.value })}
        />
      </label>
    </fieldset>
  );
}

export type QuestionCardProps = CardProps & {
  /** False for the Brief's copy of the card: the one in the conversation is the one that takes focus. */
  takeFocus?: boolean;
};

/**
 * Claude asked something. Each question is answered by choice or in the
 * owner's own words. The draft lives outside the card, so the conversation's
 * card and the Brief's show and change the same answer.
 */
export function QuestionCard({ request, onDecide, takeFocus }: QuestionCardProps) {
  const questions = request.questions ?? [];
  const { busy, error, run } = useDecision(onDecide);
  const { answers, setAnswer } = useAnswerDrafts(request.id);
  const answerFor = (q: Question) => answers[q.question] ?? EMPTY;
  const complete = questions.length > 0 && questions.every((q) => answerText(answerFor(q)) !== '');
  const submit = () =>
    run('allow', {
      decision: 'allow',
      answers: Object.fromEntries(questions.map((q) => [q.question, answerText(answerFor(q))])),
    });
  return (
    <CardShell title={request.title ?? 'Claude has a question'} kind="question" error={error} takeFocus={takeFocus}>
      {questions.length === 0 && <p className="ses-card__text">{request.inputSummary}</p>}
      {questions.map((question) => (
        <QuestionField
          key={question.question}
          question={question}
          answer={answerFor(question)}
          disabled={busy !== null}
          onChange={(answer) => setAnswer(question.question, answer)}
        />
      ))}
      <div className="ses-card__actions">
        <Button variant="primary" size="sm" loading={busy === 'allow'} disabled={!complete || (busy !== null && busy !== 'allow')} onClick={submit}>
          Submit answers
        </Button>
        <Button variant="quiet" size="sm" loading={busy === 'deny'} disabled={busy !== null && busy !== 'deny'} onClick={() => run('deny', { decision: 'deny' })}>
          Dismiss
        </Button>
        {!complete && questions.length > 1 && <span className="ses-card__hint">Answer every question to submit.</span>}
      </div>
    </CardShell>
  );
}

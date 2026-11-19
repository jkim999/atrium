import { useOpenSession } from '../../state/open-session';
import type { ToolCall } from '../groups';
import { StationGlyph } from '../StationGlyph';
import '../asked.css';
import { type Asked, answersIn, questionsOf } from '../question';
import type { TurnState } from './turn-state';

export type QuestionRecordProps = { item: ToolCall; turn: TurnState };

function stateOf(item: ToolCall, answered: boolean, turn: TurnState): { word: string; glyph: 'done' | 'waiting' | 'interrupted' } {
  if (answered) return { word: 'Answered', glyph: 'done' };
  if (item.result === undefined && item.status === 'running' && turn === 'live') return { word: 'Waiting for an answer', glyph: 'waiting' };
  return { word: 'Not answered', glyph: 'interrupted' };
}

function Row({ asked, answer }: { asked: Asked; answer: string | undefined }) {
  return (
    <div className="ses-asked__row">
      <dt className="ses-asked__question">{asked.question}</dt>
      {answer !== undefined ? (
        <dd className="ses-asked__answer">{answer === '' ? '(no answer)' : answer}</dd>
      ) : asked.options.length > 0 && (
        <dd className="ses-asked__options">
          <span className="visually-hidden">Options: </span>
          {asked.options.map((option) => (
            <span key={option.label} className="ses-asked__option" title={option.description}>{option.label}</span>
          ))}
        </dd>
      )}
    </div>
  );
}

/**
 * A question Claude asked, as a record in the turn: what was asked and what
 * was answered (read from the call's result), or the options while it waits.
 * It stands where a bare `AskUserQuestion` tool row would say nothing.
 */
export function QuestionRecord({ item, turn }: QuestionRecordProps) {
  const questions = questionsOf(item.input);
  const answers = item.status === 'ok' ? answersIn(item.result, questions) : {};
  const answered = questions.length > 0 && questions.some((q) => answers[q.question] !== undefined);
  const { word, glyph } = stateOf(item, answered, turn);
  // While the card for this question is open just below, the record does not repeat the
  // question and its options above it: one line says it is waiting, the card carries the rest.
  const first = questions[0]?.question;
  const carded = useOpenSession((state) => glyph === 'waiting' && first !== undefined && state.permissions.some(
    (request) => request.kind === 'question' && state.resolutions[request.id] === undefined && request.questions?.[0]?.question === first,
  ));
  if (carded) {
    return (
      <div className="ses-asked" data-state={glyph} data-carded>
        <p className="ses-asked__head">
          <StationGlyph outcome={glyph} />
          <span className="ses-asked__what">Claude asked</span>
          <span className="ses-asked__state">{word}, below</span>
        </p>
      </div>
    );
  }
  return (
    <div className="ses-asked" data-state={glyph}>
      <p className="ses-asked__head">
        <StationGlyph outcome={glyph} />
        <span className="ses-asked__what">Claude asked</span>
        <span className="ses-asked__state">{word}</span>
      </p>
      {questions.length === 0 ? (
        <p className="ses-asked__question">{item.summary}</p>
      ) : (
        <dl className="ses-asked__list">
          {questions.map((asked) => <Row key={asked.question} asked={asked} answer={answers[asked.question]} />)}
        </dl>
      )}
    </div>
  );
}

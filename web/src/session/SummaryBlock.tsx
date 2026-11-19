import type { Brief } from '@shared/schema';
import { RefreshCw } from 'lucide-react';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Skeleton } from '../ui/Skeleton';
import { Stamp } from './Stamp';
import { ago, plural } from './format';

export type SummaryBlockProps = {
  summary: Brief['summary'];
  recap: Brief['recap'];
  /** How many turns began after the recap was written; it is then labelled as behind by that many. */
  turnsSinceRecap?: number;
  state: 'idle' | 'pending' | 'failed';
  /** Offer "Write a summary" when there is none and nothing else on the panel asks for one. */
  offer: boolean;
  onRefresh: () => void;
  now: number;
};

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="ses-summary__list">
      <h3 className="ses-brief__label">{title}</h3>
      <ul>
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}

function Written({ summary, state, onRefresh, now }: Pick<SummaryBlockProps, 'state' | 'onRefresh' | 'now'> & { summary: NonNullable<Brief['summary']> }) {
  return (
    <>
      <div className="ses-summary__meta">
        {/* Model-written text is always marked as such, with its age (PRODUCT.md: derived, never asserted). */}
        <Stamp className="ses-brief__label" parts={['Summary', summary.model, ago(summary.generatedAt, now)]} />
        <IconButton label="Refresh summary" size="sm" disabled={state === 'pending'} onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden="true" />
        </IconButton>
      </div>
      <h2 className="ses-summary__headline">{summary.headline}</h2>
      {summary.standing && <p className="ses-summary__standing">{summary.standing}</p>}
      {summary.next && (
        <div className="ses-summary__list">
          <h3 className="ses-brief__label">Next</h3>
          <p>{summary.next}</p>
        </div>
      )}
      <List title="Decisions" items={summary.decisions} />
      <List title="Open questions" items={summary.openQuestions} />
      {state === 'pending' && <p className="ses-brief__quiet" role="status">Writing a newer summary…</p>}
    </>
  );
}

/** The model-written summary when there is one, else Claude Code's own recap; both labelled with their age. */
export function SummaryBlock({ summary, recap, turnsSinceRecap = 0, state, offer, onRefresh, now }: SummaryBlockProps) {
  const failed = state === 'failed' && (
    <p className="ses-brief__quiet">
      The summary could not be written. Everything below still comes straight from the transcript.{' '}
      <button type="button" className="ses-link" onClick={onRefresh}>Try again</button>
    </p>
  );
  if (summary) {
    return (
      <section className="ses-summary">
        <Written summary={summary} state={state} onRefresh={onRefresh} now={now} />
        {failed}
      </section>
    );
  }
  if (state === 'pending') {
    return (
      <section className="ses-summary" role="status" aria-label="Writing a summary">
        <Skeleton width="40%" height={10} />
        <Skeleton height={20} />
        <Skeleton width="85%" />
        <Skeleton width="60%" />
      </section>
    );
  }
  if (!recap && !failed && !offer) return null;
  return (
    <section className="ses-summary">
      {recap && (
        <>
          <Stamp
            className="ses-brief__label"
            parts={['Claude Code recap', ago(recap.at, now), ...(turnsSinceRecap > 0 ? [`before the last ${plural(turnsSinceRecap, 'turn')}`] : [])]}
          />
          <p className="ses-summary__standing">{recap.text}</p>
        </>
      )}
      {failed}
      {offer && !failed && <Button size="sm" onClick={onRefresh}>Write a summary</Button>}
    </section>
  );
}

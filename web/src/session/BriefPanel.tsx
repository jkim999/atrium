import type { Brief, SessionEntry } from '@shared/schema';
import { FilesTouched } from './FilesTouched';
import { SinceYouLeft } from './SinceYouLeft';
import { SummaryBlock } from './SummaryBlock';
import { TaskList } from './TaskList';
import './brief.css';
import { plural, useNow } from './format';

export type BriefPanelProps = {
  entry: SessionEntry;
  brief: Brief;
  deltaSnapshot: Brief['delta'];
  summaryState: 'idle' | 'pending' | 'failed';
  /** True when a card in the conversation already asks for what `brief.pending` describes. */
  canAnswerHere: boolean;
  onSummary: () => void;
  /** Injected in tests; defaults to a ticking clock. */
  now?: number;
};

/**
 * "What is this session doing and what does it need from me?" — answered top
 * down: what you missed, where it stands, then the standing record.
 */
export function BriefPanel({ entry, brief, deltaSnapshot, summaryState, canAnswerHere, onSummary, now }: BriefPanelProps) {
  const ticking = useNow();
  const at = now ?? ticking;
  return (
    <div className="ses-brief">
      {brief.pending && !canAnswerHere && (
        <p className="ses-brief__waiting">{`Waiting in the terminal: ${brief.pending.text}`}</p>
      )}
      {deltaSnapshot && (
        <SinceYouLeft delta={deltaSnapshot} brief={brief} catchingUp={summaryState === 'pending'} onCatchUp={onSummary} />
      )}
      <SummaryBlock
        summary={brief.summary}
        recap={brief.recap}
        state={summaryState}
        offer={!deltaSnapshot && brief.stations.length > 0}
        onRefresh={onSummary}
        now={at}
      />
      {brief.goal && (
        <section className="ses-brief__section">
          <h3 className="ses-brief__label">Goal</h3>
          <p className="ses-brief__goal">{brief.goal}</p>
        </section>
      )}
      <TaskList tasks={brief.tasks} />
      <FilesTouched files={brief.files} cwd={entry.cwd} />
      {brief.unreadableLines > 0 && (
        <p className="ses-brief__quiet" title="Lines of the transcript that could not be parsed and were skipped.">
          {`${plural(brief.unreadableLines, 'line')} unreadable`}
        </p>
      )}
    </div>
  );
}

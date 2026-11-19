import type { Brief, SessionEntry } from '@shared/schema';
import type { ReactNode } from 'react';
import type { MissedVisual } from '../state/missed-visuals';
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
  /** What the session is waiting on the owner for, when it is (`BriefWaiting`); shown first. */
  waiting?: ReactNode;
  /** Drawings the owner has not seen, as they stood when the visit began. */
  missedVisuals?: readonly MissedVisual[];
  onSummary: () => void;
  onStation?: (uuid: string) => void;
  onVisual?: (visual: MissedVisual) => void;
  /** Injected in tests; defaults to a ticking clock. */
  now?: number;
};

/**
 * "What is this session doing and what does it need from me?" — answered top
 * down: what you missed, where it stands, then the standing record.
 */
export function BriefPanel(props: BriefPanelProps) {
  const { entry, brief, deltaSnapshot, summaryState, waiting, missedVisuals = [], onSummary, now } = props;
  const ticking = useNow();
  const at = now ?? ticking;
  return (
    <div className="ses-brief">
      {waiting}
      {(deltaSnapshot || missedVisuals.length > 0) && (
        <SinceYouLeft
          delta={deltaSnapshot}
          visuals={missedVisuals}
          brief={brief}
          catchingUp={summaryState === 'pending'}
          onCatchUp={onSummary}
          onStation={props.onStation}
          onVisual={props.onVisual}
        />
      )}
      <SummaryBlock
        summary={brief.summary}
        recap={brief.recap}
        turnsSinceRecap={brief.recap === null ? 0 : brief.stations.filter((station) => station.at > (brief.recap?.at ?? 0)).length}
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

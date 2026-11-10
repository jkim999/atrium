import type { Brief, Station } from '@shared/schema';
import { useId } from 'react';
import { Button } from '../ui/Button';
import { StationGlyph, outcomeWord } from './StationGlyph';
import { baseName, plural } from './format';
import { stationLabel } from './model';

export type SinceYouLeftProps = {
  /** The delta as it stood when this visit began; it does not shrink when the session is marked seen. */
  delta: NonNullable<Brief['delta']>;
  brief: Brief;
  catchingUp: boolean;
  onCatchUp: () => void;
};

const MAX_STATIONS = 6;
const MAX_FILES = 5;

function signature(station: Station): string {
  const { edits, commands, errors } = station.activity;
  return [
    edits > 0 ? plural(edits, 'edit') : '',
    commands > 0 ? plural(commands, 'command') : '',
    errors > 0 ? plural(errors, 'error') : '',
  ].filter(Boolean).join(' · ');
}

/** What happened while the owner was away, drawn as the unseen stretch of the line. */
export function SinceYouLeft({ delta, brief, catchingUp, onCatchUp }: SinceYouLeftProps) {
  const headingId = useId();
  const missed = brief.stations.slice(delta.fromStation, delta.fromStation + delta.stations);
  const shown = missed.slice(-MAX_STATIONS);
  const earlier = missed.length - shown.length;
  const files = delta.files.slice(0, MAX_FILES);
  return (
    <section className="ses-since" aria-labelledby={headingId}>
      <h2 id={headingId} className="ses-since__heading">{`${plural(delta.stations, 'turn')} since you left`}</h2>
      <ol className="ses-since__line">
        {earlier > 0 && <li className="ses-since__earlier">{`${plural(earlier, 'earlier turn')} not listed`}</li>}
        {shown.map((station) => (
          <li key={station.uuid} className="ses-since__station">
            <StationGlyph outcome={station.outcome} unseen />
            <span className="ses-since__no num">{station.index + 1}</span>
            <span className="ses-since__label">{stationLabel(station, brief)}</span>
            <span className="visually-hidden">{`, ${outcomeWord(station.outcome)}`}</span>
            {signature(station) && <span className="ses-since__activity">{signature(station)}</span>}
          </li>
        ))}
      </ol>
      <ul className="ses-since__facts">
        {delta.files.length > 0 && (
          <li>
            <span className="ses-since__fact">{plural(delta.files.length, 'file')} changed</span>
            <span className="ses-since__files">
              {files.map((path) => <code key={path} title={path}>{baseName(path)}</code>)}
              {delta.files.length > files.length && <span>{`+${delta.files.length - files.length} more`}</span>}
            </span>
          </li>
        )}
        {delta.errors > 0 && (
          <li className="ses-since__errors">
            <StationGlyph outcome="error" size={14} />
            <span className="ses-since__fact">{plural(delta.errors, 'error')}</span>
          </li>
        )}
      </ul>
      <Button size="sm" loading={catchingUp} onClick={onCatchUp}>Catch me up</Button>
    </section>
  );
}

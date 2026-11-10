import type { Brief, Station } from '@shared/schema';
import { type MouseEvent, useId } from 'react';
import type { MissedVisual } from '../state/missed-visuals';
import { Button } from '../ui/Button';
import { StationGlyph, outcomeWord } from './StationGlyph';
import { baseName, plural } from './format';
import { stationLabel } from './model';

export type SinceYouLeftProps = {
  /** The delta as it stood when this visit began; it does not shrink when the session is marked seen. Null when only drawings were missed. */
  delta: Brief['delta'];
  /** What Claude drew or redrew that this browser had not shown when the visit began. */
  visuals?: readonly MissedVisual[];
  brief: Brief;
  catchingUp: boolean;
  onCatchUp: () => void;
  /** Scroll the conversation to a turn. */
  onStation?: (uuid: string) => void;
  /** Open a visual on the canvas. */
  onVisual?: (visual: MissedVisual) => void;
};

const MAX_STATIONS = 6;
const MAX_FILES = 5;
const NO_VISUALS: readonly MissedVisual[] = [];
const VERB: Record<MissedVisual['what'], string> = { drew: 'Claude drew', updated: 'Claude updated' };

function signature(station: Station): string {
  const { edits, commands, errors } = station.activity;
  return [
    edits > 0 ? plural(edits, 'edit') : '',
    commands > 0 ? plural(commands, 'command') : '',
    errors > 0 ? plural(errors, 'error') : '',
  ].filter(Boolean).join(' · ');
}

type MissedTurnProps = { station: Station; brief: Brief; onStation?: (uuid: string) => void };

/** One missed turn. Its label is a link to that turn: the address works by itself, a click scrolls there. */
function MissedTurn({ station, brief, onStation }: MissedTurnProps) {
  const go = (event: MouseEvent) => {
    if (!onStation || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onStation(station.uuid);
  };
  return (
    <li className="ses-since__station">
      <StationGlyph outcome={station.outcome} unseen />
      <span className="ses-since__no num">{station.index + 1}</span>
      <a className="ses-since__label ses-since__link" href={`?station=${encodeURIComponent(station.uuid)}`} onClick={go}>
        {stationLabel(station, brief)}
        <span className="visually-hidden">{`, turn ${station.index + 1}, ${outcomeWord(station.outcome)}`}</span>
      </a>
      {signature(station) && <span className="ses-since__activity">{signature(station)}</span>}
    </li>
  );
}

/** What happened while the owner was away, drawn as the unseen stretch of the line; every entry goes to what it names. */
export function SinceYouLeft({ delta, visuals = NO_VISUALS, brief, catchingUp, onCatchUp, onStation, onVisual }: SinceYouLeftProps) {
  const headingId = useId();
  const missed = delta ? brief.stations.slice(delta.fromStation, delta.fromStation + delta.stations) : [];
  const shown = missed.slice(-MAX_STATIONS);
  const earlier = missed.length - shown.length;
  const allFiles = delta?.files ?? [];
  const files = allFiles.slice(0, MAX_FILES);
  if (!delta && visuals.length === 0) return null;
  return (
    <section className="ses-since" aria-labelledby={headingId}>
      <h2 id={headingId} className="ses-since__heading">
        {delta ? `${plural(delta.stations, 'turn')} since you left` : 'Since you left'}
      </h2>
      {missed.length > 0 && (
        <ol className="ses-since__line">
          {earlier > 0 && <li className="ses-since__earlier">{`${plural(earlier, 'earlier turn')} not listed`}</li>}
          {shown.map((station) => <MissedTurn key={station.uuid} station={station} brief={brief} onStation={onStation} />)}
        </ol>
      )}
      {visuals.length > 0 && (
        <ul className="ses-since__drawn" aria-label="On the canvas">
          {visuals.map((visual) => (
            <li key={visual.id}>
              <button type="button" className="ses-since__link" onClick={() => onVisual?.(visual)}>
                <span className="ses-since__verb">{VERB[visual.what]}</span>
                {' '}
                <span className="ses-since__title">{visual.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="ses-since__facts">
        {allFiles.length > 0 && (
          <li>
            <span className="ses-since__fact">{plural(allFiles.length, 'file')} changed</span>
            <span className="ses-since__files">
              {files.map((path) => <code key={path} title={path}>{baseName(path)}</code>)}
              {allFiles.length > files.length && <span>{`+${allFiles.length - files.length} more`}</span>}
            </span>
          </li>
        )}
        {delta !== null && delta.errors > 0 && (
          <li className="ses-since__errors">
            <StationGlyph outcome="error" size={14} />
            <span className="ses-since__fact">{plural(delta.errors, 'error')}</span>
          </li>
        )}
      </ul>
      {delta && <Button size="sm" loading={catchingUp} onClick={onCatchUp}>Catch me up</Button>}
    </section>
  );
}

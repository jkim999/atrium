import type { Station } from '@shared/schema';
import { StationGlyph, outcomeWord } from './StationGlyph';
import { clock } from './format';

export type StationDividerProps = {
  /** The station's uuid, also when the brief does not know the station yet. */
  uuid: string | null;
  station: Station | undefined;
  /** Shown beside the number unless it only repeats the prompt below. */
  label: string | null;
  at: number;
  now: number;
  pending: boolean;
  flash: boolean;
};

/** A stretch of line with its station on it: glyph, turn number, label, time. */
export function StationDivider({ uuid, station, label, at, now, pending, flash }: StationDividerProps) {
  return (
    <header
      className="ses-station"
      data-station={uuid ?? undefined}
      data-flash={flash || undefined}
      data-unseen={station ? !station.seen : undefined}
      tabIndex={-1}
    >
      <StationGlyph outcome={station?.outcome ?? 'waiting'} unseen={station ? !station.seen : false} />
      {station ? (
        <span className="ses-station__no num">{station.index + 1}</span>
      ) : (
        <span className="ses-station__no">{pending ? 'Queued' : 'New'}</span>
      )}
      {station && <span className="visually-hidden">{outcomeWord(station.outcome)}</span>}
      {label && <span className="ses-station__label truncate">{label}</span>}
      <span className="ses-station__rule" aria-hidden="true" />
      <time className="ses-station__time num" dateTime={new Date(at).toISOString()}>{clock(at, now)}</time>
    </header>
  );
}

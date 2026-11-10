import type { Station } from '@shared/schema';

/**
 * Whether the turn an item sits in can still produce results: `live` while it
 * runs or waits, `errored` when it stopped on an error, `ended` otherwise.
 */
export type TurnState = 'live' | 'ended' | 'errored';

/**
 * A turn the brief does not know yet has only just begun. Otherwise only the
 * last turn can be live, and only while the session is actually running it
 * (`active`) or it waits on the owner.
 */
export function turnStateOf(station: Station | undefined, isLast: boolean, active: boolean): TurnState {
  if (station === undefined) return 'live';
  if (station.outcome === 'error') return 'errored';
  if (station.outcome === 'interrupted') return 'ended';
  return isLast && (active || station.outcome === 'running' || station.outcome === 'waiting') ? 'live' : 'ended';
}

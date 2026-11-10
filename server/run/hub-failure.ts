/**
 * A driver failure the hub saw end a turn (spec §10). It stands until the next message is sent
 * from Atrium, or until the session moves on elsewhere: a station that started after the failure
 * and is not the one that failed (the owner carried on in a terminal) supersedes it.
 */
export type HubFailure = { message: string; stationUuid: string | null; at: number };

export function standingFailure(f: HubFailure | null, last: { uuid: string; at: number } | undefined): string | null {
  if (f === null) return null;
  if (last !== undefined && last.uuid !== f.stationUuid && last.at > f.at) return null;
  return f.message;
}

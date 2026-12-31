import type { Attention, SessionEntry } from '@shared/schema';

let counter = 0;

/** A valid synthetic SessionEntry for web tests and the dev kit. Never real transcript data. */
export function makeEntry(partial: Partial<SessionEntry> = {}): SessionEntry {
  counter += 1;
  const n = String(counter).padStart(12, '0');
  return {
    id: `00000000-0000-4000-8000-${n}`,
    title: `Session ${counter}`,
    cwd: '/work/example',
    project: 'example',
    createdAt: 1_000,
    updatedAt: 2_000 + counter,
    sortAt: 2_000 + counter,
    origin: 'atrium',
    live: 'none',
    attention: 'quiet' as Attention,
    standing: 'Nothing pending.',
    standingSource: 'label',
    stationCount: 0,
    unseenStations: 0,
    tail: [],
    pinned: false,
    archived: false,
    ...partial,
  };
}

/**
 * Which revision of each visual the owner has looked at, per browser, in
 * `localStorage['atrium.viewed-visuals']` as `{ sessionId: { visualId: revision } }`.
 * A visual whose current revision is newer than its viewed one is unviewed,
 * however it arrived: live, in a session opened later, or before a reload.
 */

export const VIEWED_KEY = 'atrium.viewed-visuals';
/** A visual this browser has never shown. */
export const NEVER_VIEWED = -1;

type Viewed = Record<string, Record<string, number>>;

let cache: Viewed | null = null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parse(raw: string | null): Viewed {
  try {
    const stored: unknown = JSON.parse(raw ?? 'null');
    if (!isRecord(stored)) return {};
    const sessions = Object.entries(stored).filter((pair): pair is [string, Record<string, unknown>] => isRecord(pair[1]));
    return Object.fromEntries(sessions.map(([sessionId, visuals]) => [
      sessionId,
      Object.fromEntries(Object.entries(visuals).filter((pair): pair is [string, number] => Number.isFinite(pair[1]))),
    ]));
  } catch {
    return {}; // unreadable storage: everything counts as not yet viewed
  }
}

function read(): Viewed {
  if (cache !== null) return cache;
  try {
    cache = parse(localStorage.getItem(VIEWED_KEY));
  } catch {
    cache = {}; // storage blocked: views are remembered for this page only
  }
  return cache;
}

function write(next: Viewed): void {
  cache = next;
  try {
    localStorage.setItem(VIEWED_KEY, JSON.stringify(next));
  } catch {
    // storage blocked or full: the in-memory copy still serves this page
  }
}

if (typeof window !== 'undefined') {
  // Another tab looked at something: read it again on next use.
  window.addEventListener('storage', (event) => {
    if (event.key === VIEWED_KEY || event.key === null) cache = null;
  });
}

export function viewedRevision(sessionId: string, visualId: string): number {
  return read()[sessionId]?.[visualId] ?? NEVER_VIEWED;
}

/** Record that the owner has seen this revision. Never moves a mark backwards. */
export function markViewed(sessionId: string, visualId: string, revision: number): void {
  if (viewedRevision(sessionId, visualId) >= revision) return;
  const all = read();
  write({ ...all, [sessionId]: { ...all[sessionId], [visualId]: revision } });
}

export function forgetVisual(sessionId: string, visualId: string): void {
  const session = read()[sessionId];
  if (session?.[visualId] === undefined) return;
  const rest = Object.fromEntries(Object.entries(session).filter(([id]) => id !== visualId));
  write({ ...read(), [sessionId]: rest });
}

/** The sessions that have marks, for pruning. */
export function viewedSessionIds(): string[] {
  return Object.keys(read());
}

/** Keep marks only for sessions that still exist. */
export function pruneViewed(existing: ReadonlySet<string>): void {
  const all = read();
  const kept = Object.entries(all).filter(([sessionId]) => existing.has(sessionId));
  if (kept.length !== Object.keys(all).length) write(Object.fromEntries(kept));
}

export function forgetSessions(removed: readonly string[]): void {
  if (removed.length === 0) return;
  const gone = new Set(removed);
  pruneViewed(new Set(viewedSessionIds().filter((id) => !gone.has(id))));
}

export function resetViewedForTests(): void {
  cache = null;
  try {
    localStorage.removeItem(VIEWED_KEY);
  } catch {
    // nothing stored
  }
}

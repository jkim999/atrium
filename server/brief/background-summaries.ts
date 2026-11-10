/**
 * Summaries for sessions the owner has not opened. The Network is where the owner returns, and a
 * row is only as good as its sentence; without this a summary exists only for sessions already
 * opened. One model call per session per finished turn, after the session has been still a while.
 */
import type { SessionEntry, Summary } from '../../shared/schema';
import type { Summarizer } from './summarizer';

/** A session must be still this long, so a conversation in progress is not summarised turn by turn. */
export const SETTLE_MS = 2 * 60_000;
/** Older sessions are left alone until opened. */
export const RECENT_MS = 14 * 24 * 60 * 60_000;
export const SWEEP_MS = 30_000;
/** Requests started per sweep; the rest wait for the next one. */
export const PER_SWEEP = 4;

export type BackgroundOptions = {
  index: { list(o: { programmatic: boolean; archived: boolean }): SessionEntry[] };
  state: { settings: { autoSummary: boolean }; summaryOf(id: string): Promise<Summary | null> };
  summarizer: Pick<Summarizer, 'request'>;
  now?: () => number;
  sweepMs?: number;
};

/** The newest station of the row's tail that is not running or waiting. */
const lastFinishedUuid = (e: SessionEntry): string | null =>
  e.tail.findLast((s) => s.outcome !== 'running' && s.outcome !== 'waiting')?.uuid ?? null;

/** True when the session is worth a summary now and `summary` does not already reach its last turn. */
export function wantsSummary(e: SessionEntry, summary: Summary | null, now: number): boolean {
  if (e.origin === 'programmatic' || e.archived || e.stationCount < 2) return false;
  if (e.attention === 'working' || e.running !== undefined) return false;
  const idle = now - e.updatedAt;
  if (idle < SETTLE_MS || idle > RECENT_MS) return false;
  const last = lastFinishedUuid(e);
  return last !== null && summary?.coversThroughUuid !== last;
}

export class BackgroundSummaries {
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;
  private readonly now: () => number;

  constructor(private readonly o: BackgroundOptions) {
    this.now = o.now ?? Date.now;
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => void this.sweep(), this.o.sweepMs ?? SWEEP_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** Request summaries for up to PER_SWEEP sessions, most recent first. Returns the ids requested. */
  async sweep(): Promise<string[]> {
    if (this.sweeping || !this.o.state.settings.autoSummary) return [];
    this.sweeping = true;
    try {
      const now = this.now();
      const recent = this.o.index
        .list({ programmatic: false, archived: false })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const wanted: string[] = [];
      for (const entry of recent) {
        if (wanted.length >= PER_SWEEP) break;
        if (wantsSummary(entry, await this.o.state.summaryOf(entry.id), now)) wanted.push(entry.id);
      }
      // The summariser keeps one request per session, two in flight, and backs off after a failure.
      for (const id of wanted) void this.o.summarizer.request(id);
      return wanted;
    } finally {
      this.sweeping = false;
    }
  }
}

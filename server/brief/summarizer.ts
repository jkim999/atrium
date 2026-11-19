import type { Brief, ServerEvent, SessionEntry, Summary } from '../../shared/schema';
import type { SessionIndex } from '../index/session-index';
import type { AtriumState } from '../store/state';
import { parseReply, summaryPrompt } from './summary-prompt';

export { summaryPrompt, parseReply, firstObject } from './summary-prompt';

export const SUMMARY_MODEL = 'claude-haiku-5-5';
export const SUMMARY_TIMEOUT_MS = 60_000;
export const MAX_IN_FLIGHT = 2;
export const FAILURE_BACKOFF_MS = 5 * 60_000;

export type OneShot = (o: { prompt: string; model: string; signal?: AbortSignal }) => Promise<string>;

export interface SummarySockets {
  toSession(sessionId: string, e: ServerEvent): void;
}

export type SummarizerOptions = {
  oneShot: OneShot;
  state: AtriumState;
  index: SessionIndex;
  sockets: SummarySockets;
  now?: () => number;
  timeoutMs?: number;
  maxInFlight?: number;
  backoffMs?: number;
  /** Receives one line per attempt: session id, duration, outcome. Never prompt or reply text. */
  log?: (line: string) => void;
};

class SummaryError extends Error {}

/** The newest station that is not running or waiting. */
export function lastFinished(brief: Brief): Brief['stations'][number] | null {
  return brief.stations.findLast((s) => s.outcome !== 'running' && s.outcome !== 'waiting') ?? null;
}

/** True when the summary reaches the last finished station and that station is still on the chain. */
export function covers(brief: Brief): boolean {
  const last = lastFinished(brief);
  const s = brief.summary;
  if (last === null || s === null) return false;
  return s.coversThroughUuid === last.uuid && brief.stations.some((st) => st.uuid === s.coversThroughUuid);
}

export class Summarizer {
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly failedAt = new Map<string, number>();
  private readonly queue: Array<() => void> = [];
  private active = 0;
  private readonly now: () => number;

  constructor(private readonly o: SummarizerOptions) {
    this.now = o.now ?? Date.now;
  }

  /**
   * Start a summary. One request per session at a time (a second call returns the same promise).
   * Never rejects: failures become `summary.failed`. An automatic request is skipped while the
   * last failure is under five minutes old; an explicit one (the button) always runs.
   */
  request(sessionId: string, opts: { explicit?: boolean } = {}): Promise<void> {
    const existing = this.inflight.get(sessionId);
    if (existing !== undefined) return existing;
    if (opts.explicit !== true && this.inBackoff(sessionId)) return Promise.resolve();
    const job = this.slot(() => this.attempt(sessionId)).finally(() => this.inflight.delete(sessionId));
    this.inflight.set(sessionId, job);
    return job;
  }

  private inBackoff(id: string): boolean {
    const at = this.failedAt.get(id);
    return at !== undefined && this.now() - at < (this.o.backoffMs ?? FAILURE_BACKOFF_MS);
  }

  private async slot(job: () => Promise<void>): Promise<void> {
    if (this.active >= (this.o.maxInFlight ?? MAX_IN_FLIGHT)) await new Promise<void>((r) => this.queue.push(r));
    this.active += 1;
    try {
      await job();
    } finally {
      this.active -= 1;
      this.queue.shift()?.();
    }
  }

  private async attempt(id: string): Promise<void> {
    const started = this.now();
    let outcome = 'ok';
    try {
      const summary = await this.generate(id);
      this.failedAt.delete(id);
      this.o.sockets.toSession(id, { type: 'summary.ready', sessionId: id, summary });
    } catch (err) {
      const message = err instanceof SummaryError ? err.message : 'Summary unavailable';
      outcome = message;
      this.failedAt.set(id, this.now());
      this.o.sockets.toSession(id, { type: 'summary.failed', sessionId: id, message });
    }
    (this.o.log ?? ((l) => console.error(l)))(`summary ${id} ${this.now() - started}ms ${outcome}`);
  }

  private async generate(id: string): Promise<Summary> {
    const detail = await this.o.index.detail(id);
    if (detail === null) throw new SummaryError('Session not found');
    const { brief } = detail;
    const last = lastFinished(brief);
    if (last === null) throw new SummaryError('Nothing to summarize yet');
    const reply = await this.ask(summaryPrompt(brief));
    const content = parseReply(reply, new Set(brief.stations.map((s) => s.uuid)));
    if (content === null) throw new SummaryError('Summary reply was not usable');
    const summary: Summary = {
      ...content,
      generatedAt: this.now(),
      coversThroughUuid: last.uuid,
      model: SUMMARY_MODEL,
    };
    await this.o.state.saveSummary(id, summary);
    await this.o.index.refresh(id);
    return summary;
  }

  private async ask(prompt: string): Promise<string> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new SummaryError('Summary timed out'));
      }, this.o.timeoutMs ?? SUMMARY_TIMEOUT_MS);
    });
    try {
      return await Promise.race([
        this.o.oneShot({ prompt, model: SUMMARY_MODEL, signal: controller.signal }),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Automatic trigger for the session-detail route: request a summary when the setting is on, the
 * session is not programmatic, has at least two stations, and the summary does not cover the last
 * finished station. Fire and forget.
 */
export function maybeAutoSummarize(
  summarizer: Pick<Summarizer, 'request'>,
  state: { settings: { autoSummary: boolean } },
  entry: Pick<SessionEntry, 'id' | 'origin'>,
  brief: Brief,
): void {
  if (!state.settings.autoSummary || entry.origin === 'programmatic') return;
  if (brief.stations.length < 2 || lastFinished(brief) === null || covers(brief)) return;
  void summarizer.request(entry.id);
}

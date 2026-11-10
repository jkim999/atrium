/**
 * A stand-in for Claude Code that needs no model: it writes a transcript into
 * `claudeHome` the way the CLI does (incrementally, same shapes) and emits the driver
 * events a real session would, with short gaps. Used by every test and by the demo
 * (`ATRIUM_DRIVER=fake`). Scripts are chosen by prompt keyword (fake-script.ts).
 */
import { randomUUID } from 'node:crypto';
import type { Summary } from '../../shared/schema';
import { AsyncQueue } from './async-queue';
import type { AgentDriver, DriverEvent, DriverSession, OneShotOptions, SentMessage, StartOptions } from './driver';
import { FAKE_MODEL, promptEntry } from './fake-entries';
import { runScript } from './fake-script';
import { FakeTranscript } from './fake-transcript';
import { FakeAbort, FakeCrash, FakeTurn } from './fake-turn';

/**
 * `fold`: a message sent while a turn runs is folded into that turn (written to the transcript,
 * answered by the running turn, no `turn_started` of its own), as the real CLI can do.
 */
export type FakeDriverOptions = { claudeHome: string; stepMs?: number; slowMs?: number; fold?: boolean };
type Timing = { claudeHome: string; stepMs: number; slowMs: number; fold: boolean };

/** What the real SDK reports as the result of a turn the owner interrupted. */
export const INTERRUPT_DIAGNOSTIC = '[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=tool_use';

export const FAKE_STEP_MS = 20;
export const FAKE_SLOW_MS = 3000;

class FakeSession implements DriverSession {
  private readonly out = new AsyncQueue<DriverEvent>();
  private readonly inbox: SentMessage[] = [];
  private readonly transcript: Promise<FakeTranscript | null>;
  private draining = false;
  private turnCtrl: AbortController | null = null;
  private closed = false;
  private crashed: Error | null = null;
  private readonly sessionId: string;
  readonly events: AsyncIterable<DriverEvent>;

  constructor(private readonly o: StartOptions, private readonly t: Timing) {
    const sessionId = o.resume !== undefined && o.fork !== true ? o.resume : (o.sessionId ?? randomUUID());
    this.sessionId = sessionId;
    this.transcript = FakeTranscript.open({ claudeHome: t.claudeHome, cwd: o.cwd, sessionId, resume: o.resume, fork: o.fork })
      .then((tr) => {
        this.emit({ type: 'init', sessionId, model: o.model ?? FAKE_MODEL });
        // The real CLI reports idle right after init when it resumes, before any turn.
        if (o.resume !== undefined && o.fork !== true) this.emit({ type: 'state', state: 'idle' });
        return tr;
      })
      .catch((err: unknown) => {
        this.emit({ type: 'error', message: err instanceof Error ? err.message : String(err) });
        this.close();
        return null;
      });
    this.events = this.iterate();
  }

  private async *iterate(): AsyncGenerator<DriverEvent> {
    for await (const e of this.out) yield e;
    if (this.crashed !== null) throw this.crashed;
  }

  private emit(e: DriverEvent): void {
    if (!this.closed) this.out.push(e);
  }

  send(m: SentMessage): void {
    if (this.closed) return;
    if (this.t.fold && this.turnCtrl !== null) {
      void this.transcript.then((tr) => tr?.append((c, l) => promptEntry(c, l, m.text), m.uuid));
      return;
    }
    this.inbox.push(m);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      for (let m = this.inbox.shift(); m !== undefined && !this.closed; m = this.inbox.shift()) await this.turn(m);
    } catch (err) {
      console.error('atrium: fake driver turn failed', err);
      this.emit({ type: 'error', message: 'The fake session failed.' });
      this.close();
    } finally {
      this.draining = false;
    }
  }

  private async turn(m: SentMessage): Promise<void> {
    const tr = await this.transcript;
    if (tr === null || this.closed) return;
    const ctrl = new AbortController();
    this.turnCtrl = ctrl;
    // The real CLI emits init at the start of every turn, not once per session.
    this.emit({ type: 'init', sessionId: this.sessionId, model: this.o.model ?? FAKE_MODEL });
    this.emit({ type: 'turn_started', uuid: m.uuid });
    this.emit({ type: 'state', state: 'running' });
    tr.append((c, l) => promptEntry(c, l, m.text), m.uuid);
    const turn = new FakeTurn({
      emit: (e) => this.emit(e), transcript: tr, station: m.uuid, signal: ctrl.signal,
      stepMs: this.t.stepMs, slowMs: this.t.slowMs, tools: this.o.tools, onPermission: (a) => this.o.onPermission(a),
    }, m.text);
    try {
      await runScript(turn);
    } catch (err) {
      if (err instanceof FakeCrash) return this.crash(err);
      if (!(err instanceof FakeAbort)) throw err;
      if (!this.closed) {
        turn.interrupted();
        // The real SDK ends an interrupted turn with an error-typed result carrying a diagnostic.
        this.emit({ type: 'error', message: INTERRUPT_DIAGNOSTIC });
      }
    } finally {
      this.turnCtrl = null;
    }
    this.emit({ type: 'state', state: 'idle' });
  }

  private crash(err: Error): void {
    void this.transcript.then((tr) => tr?.close());
    this.crashed = err;
    this.closed = true;
    this.out.end();
  }

  interrupt(): Promise<void> {
    this.turnCtrl?.abort();
    return Promise.resolve();
  }

  close(): void {
    if (this.closed) return;
    void this.transcript.then((tr) => tr?.close());
    this.turnCtrl?.abort();
    this.emit({ type: 'closed' });
    this.closed = true;
    this.out.end();
  }
}

/** The fake's headline echoes the session's goal so demo rows stay distinguishable. */
function headlineFrom(prompt: string): string {
  const marker = 'Goal of the session:\n';
  const at = prompt.indexOf(marker);
  if (at < 0) return 'Fake session summary';
  const line = (prompt.slice(at + marker.length).split('\n')[0] ?? '').trim();
  if (line.length === 0) return 'Fake session summary';
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

function sampleSummary(model: string, prompt: string): Summary {
  return {
    headline: headlineFrom(prompt),
    standing: 'The fake driver finished its scripted work.',
    next: 'Send another prompt.',
    decisions: ['Use the fake driver for tests'],
    openQuestions: [],
    stationLabels: {},
    generatedAt: Date.now(),
    coversThroughUuid: '',
    model,
  };
}

export class FakeDriver implements AgentDriver {
  private readonly t: Timing;

  constructor(o: FakeDriverOptions) {
    this.t = { claudeHome: o.claudeHome, stepMs: o.stepMs ?? FAKE_STEP_MS, slowMs: o.slowMs ?? FAKE_SLOW_MS, fold: o.fold ?? false };
  }

  start(o: StartOptions): DriverSession {
    return new FakeSession(o, this.t);
  }

  async oneShot(o: OneShotOptions): Promise<string> {
    if (o.signal?.aborted) throw new Error('aborted');
    await new Promise((r) => setTimeout(r, this.t.stepMs));
    if (o.prompt.includes('BADJSON')) return 'This is not JSON {';
    return JSON.stringify(sampleSummary(o.model, o.prompt));
  }
}

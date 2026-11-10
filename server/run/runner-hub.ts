/**
 * Owns the sessions Atrium runs: at most one driver per session id (spec §6.5, §14).
 * Streams their items to the browser as `ServerEvent`s ('event'), bridges permissions
 * through the broker, tells the index when `has/busy/pending` change, and closes drivers
 * that sit idle. Implements the index's `HubView`.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  Brief, PermissionDecision, PermissionMode, PermissionRequest, ServerEvent, SessionEntry, TimelineItem,
} from '../../shared/schema';
import { readRegistry, type LiveProc } from '../claude/registry';
import type { AgentDriver, CanvasToolDef, DriverEvent, DriverSession, StartOptions } from './driver';
import { RunError } from './errors';
import { descendantPids } from './own-pids';
import { PermissionBroker, pendingOf, type ResolvedEvent } from './permissions';

export const IDLE_CLOSE_MS = 30 * 60_000;
export const MAX_RUNNING = 12;
export const INIT_TIMEOUT_MS = 30_000;
export const FORK_INIT_WAIT_MS = 5_000;
export const SHUTDOWN_MESSAGE = 'Atrium is shutting down.';
export const CRASH_MESSAGE = 'Claude Code stopped unexpectedly.';
export const DIAGNOSTIC_MESSAGE = 'The turn ended unexpectedly.';
const DIAGNOSTIC_PREFIX = '[ede_diagnostic]';

/** Text fit for the owner: SDK-internal diagnostics are never shown as they are. */
export function ownerMessage(message: string): string {
  return message.trimStart().startsWith(DIAGNOSTIC_PREFIX) ? DIAGNOSTIC_MESSAGE : message;
}

export type HubIndex = { get(id: string): SessionEntry | null; touch(id: string): Promise<unknown> };
/** Optional extra: index a session by id at once (used after create/fork so no watcher wait). */
export type HubTrack = { track?(id: string): Promise<SessionEntry | null> };
export type HubState = { addAtriumSession(id: string): Promise<boolean> };

export type HubOptions = {
  driver: AgentDriver;
  index: HubIndex & HubTrack;
  state: HubState;
  claudeHome: string;
  toolsFor?: (sessionIdRef: () => string) => CanvasToolDef[];
  systemAppend?: string;
  idleMs?: number;
  maxRunning?: number;
  initTimeoutMs?: number;
  forkInitWaitMs?: number;
  registry?: () => Promise<LiveProc[]>;
  childPids?: () => Promise<Set<number>>;
};

export type CreateInput = { cwd: string; prompt: string; model?: string; permissionMode?: PermissionMode };

type Held = {
  session: DriverSession;
  busy: boolean;
  station: string | null;
  queued: ReadonlyMap<string, TimelineItem>;
  errorShown: boolean;
  idleTimer: NodeJS.Timeout | null;
  /** A `state: running` was seen since the last idle (an idle before any turn means nothing). */
  ran: boolean;
  /** The owner asked to interrupt the current turn; its error result is not a failure. */
  interrupting: boolean;
  /** An "Interrupted" notice was already streamed for the current turn. */
  interruptShown: boolean;
  /** Last time the session was opened, sent to, or changed state (for making room at the cap). */
  lastUsed: number;
};
type Init = { promise: Promise<void>; resolve(): void; reject(err: Error): void };

function deferred(): Init {
  let resolve = (): void => undefined;
  let reject = (_err: Error): void => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms).unref());

export class RunnerHub extends EventEmitter {
  readonly broker = new PermissionBroker();
  private readonly held = new Map<string, Held>();
  private readonly inits = new Map<string, Init>();
  /** Driver errors that ended a session's last turn, kept until the next message (spec §10). */
  private readonly failures = new Map<string, string>();
  private ownPids: ReadonlySet<number> = new Set();
  private readonly idleMs: number;
  private readonly maxRunning: number;
  private readonly registry: () => Promise<LiveProc[]>;
  private readonly childPids: () => Promise<Set<number>>;

  constructor(private readonly o: HubOptions) {
    super();
    this.idleMs = o.idleMs ?? IDLE_CLOSE_MS;
    this.maxRunning = o.maxRunning ?? MAX_RUNNING;
    this.registry = o.registry ?? (() => readRegistry({ claudeHome: o.claudeHome }));
    this.childPids = o.childPids ?? (() => descendantPids());
    this.broker.on('requested', (r: PermissionRequest) => this.permissionRequested(r));
    this.broker.on('resolved', (r: ResolvedEvent) => this.permissionResolved(r));
  }

  // ---- HubView ----
  has(id: string): boolean {
    return this.held.has(id);
  }

  busy(id: string): boolean {
    return this.held.get(id)?.busy ?? false;
  }

  pending(id: string): Brief['pending'] {
    return pendingOf(this.broker.pendingFor(id));
  }

  ownsPid(pid: number): boolean {
    return this.ownPids.has(pid);
  }

  failed(id: string): string | null {
    return this.failures.get(id) ?? null;
  }

  /** Number of sessions holding a driver (open or running). */
  get size(): number {
    return this.held.size;
  }

  pendingPermissions(id: string): PermissionRequest[] {
    return this.broker.pendingFor(id);
  }

  resolvePermission(requestId: string, d: PermissionDecision): boolean {
    return this.broker.resolve(requestId, d);
  }

  // ---- lifecycle ----
  async create(input: CreateInput): Promise<string> {
    this.checkCap();
    const id = randomUUID();
    await this.o.state.addAtriumSession(id);
    const init = this.open(id, { cwd: input.cwd, sessionId: id, model: input.model, permissionMode: input.permissionMode ?? 'default' });
    this.sendNow(id, input.prompt);
    await this.awaitInit(id, init, this.o.initTimeoutMs ?? INIT_TIMEOUT_MS, true);
    return id;
  }

  async continue(id: string): Promise<void> {
    if (this.held.has(id)) return;
    const entry = this.entryOf(id);
    if (await this.otherLive(id)) throw new RunError('live_elsewhere', 'This session is open in another process.');
    this.checkCap();
    this.open(id, { cwd: entry.cwd, resume: id, permissionMode: 'default' });
  }

  async fork(id: string): Promise<string> {
    const entry = this.entryOf(id);
    this.checkCap();
    const forkId = randomUUID();
    await this.o.state.addAtriumSession(forkId);
    const init = this.open(forkId, { cwd: entry.cwd, resume: id, fork: true, sessionId: forkId, permissionMode: 'default' });
    await this.awaitInit(forkId, init, this.o.forkInitWaitMs ?? FORK_INIT_WAIT_MS, false);
    return forkId;
  }

  async send(id: string, text: string): Promise<{ uuid: string }> {
    if (!this.held.has(id)) throw new RunError('not_live', 'This session is not running in Atrium. Continue it first.');
    const other = await this.otherLive(id);
    if (other) throw new RunError('also_open', `This session is also open in a terminal (pid ${other.pid}).`);
    return this.sendNow(id, text);
  }

  async interrupt(id: string): Promise<void> {
    const h = this.held.get(id);
    if (h === undefined) throw new RunError('not_live', 'This session is not running in Atrium.');
    this.broker.cancelAll(id, 'Interrupted by the owner.');
    if (h.busy) this.update(id, { interrupting: true });
    await h.session.interrupt();
  }

  shutdown(): void {
    for (const [id, h] of [...this.held]) {
      this.broker.cancelAll(id, SHUTDOWN_MESSAGE);
      this.dropHeld(id, h);
    }
  }

  // ---- internals ----
  private entryOf(id: string): SessionEntry {
    const entry = this.o.index.get(id);
    if (entry === null) throw new RunError('not_found', 'Session not found.');
    return entry;
  }

  /**
   * At the cap, close the least recently used driver that is idle with nothing waiting on the
   * owner (it can be continued again at any time); refuse only when every held session is busy.
   */
  private checkCap(): void {
    if (this.held.size < this.maxRunning) return;
    const idle = [...this.held]
      .filter(([id, h]) => !h.busy && this.broker.pendingFor(id).length === 0)
      .sort(([, a], [, b]) => a.lastUsed - b.lastUsed)[0];
    if (idle === undefined) {
      throw new RunError('too_many_running', `At most ${this.maxRunning} sessions can run in Atrium at once.`);
    }
    this.dropHeld(idle[0], idle[1]);
  }

  private async otherLive(id: string): Promise<LiveProc | undefined> {
    const [procs] = await Promise.all([this.registry(), this.refreshOwnPids()]);
    return procs.find((p) => p.sessionId === id && !this.ownPids.has(p.pid));
  }

  private async refreshOwnPids(): Promise<void> {
    this.ownPids = await this.childPids();
  }

  private async awaitInit(id: string, init: Init, ms: number, required: boolean): Promise<void> {
    const outcome = await Promise.race([init.promise.then(() => null, (err: Error) => err), sleep(ms).then(() => 'timeout' as const)]);
    if (outcome === null) return;
    if (outcome instanceof Error) throw new RunError('start_failed', outcome.message);
    if (!required) return;
    const h = this.held.get(id);
    if (h !== undefined) this.dropHeld(id, h);
    throw new RunError('start_timeout', 'Claude Code did not start in time.');
  }

  private open(id: string, base: Omit<StartOptions, 'tools' | 'systemAppend' | 'onPermission'>): Init {
    const session = this.o.driver.start({
      ...base,
      tools: this.o.toolsFor?.(() => id) ?? [],
      systemAppend: this.o.systemAppend ?? '',
      onPermission: (a) => {
        this.clearIdle(id);
        return this.broker.ask(id, a);
      },
    });
    const init = deferred();
    this.inits.set(id, init);
    this.held.set(id, {
      session, busy: false, station: null, queued: new Map(), errorShown: false, idleTimer: null,
      ran: false, interrupting: false, interruptShown: false, lastUsed: Date.now(),
    });
    void this.pump(id, session);
    void this.refreshOwnPids().then(() => this.touch(id));
    this.touch(id);
    return init;
  }

  private sendNow(id: string, text: string): { uuid: string } {
    const h = this.held.get(id);
    if (h === undefined) throw new RunError('not_live', 'This session is not running in Atrium.');
    const uuid = randomUUID();
    const kind = text.trimStart().startsWith('[canvas]') ? 'canvas' : 'prompt';
    const item: TimelineItem = { type: 'user', id: uuid, stationUuid: uuid, at: Date.now(), text, kind };
    this.clearIdle(id);
    this.update(id, { lastUsed: Date.now() });
    if (this.failures.delete(id)) this.touch(id);
    if (h.busy) {
      this.update(id, { queued: new Map([...h.queued, [uuid, item]]) });
      this.emitEvent({ type: 'timeline.items', sessionId: id, items: [{ ...item, pending: true }] });
    } else {
      this.update(id, { busy: true, station: uuid });
      this.emitEvent({ type: 'timeline.items', sessionId: id, items: [item] });
      this.touch(id);
    }
    h.session.send({ uuid, text });
    return { uuid };
  }

  private async pump(id: string, session: DriverSession): Promise<void> {
    try {
      for await (const e of session.events) {
        if (this.held.get(id)?.session !== session) break;
        this.handle(id, e);
      }
    } catch (err) {
      console.error(`atrium: session ${id} failed`, err);
      this.errorNotice(id, CRASH_MESSAGE);
    } finally {
      const h = this.held.get(id);
      if (h?.session === session) this.dropHeld(id, h);
    }
  }

  private handle(id: string, e: DriverEvent): void {
    const h = this.held.get(id);
    if (h === undefined) return;
    switch (e.type) {
      case 'init': return this.inits.get(id)?.resolve();
      case 'items': return this.itemsArrived(id, e.items);
      case 'delta': return this.emitEvent({ type: 'timeline.delta', sessionId: id, itemId: e.itemId, text: e.text });
      case 'turn_started': return this.turnStarted(id, h, e.uuid);
      case 'state': return this.stateChanged(id, e.state);
      case 'error': return this.driverError(id, h, e.message);
      case 'closed': return undefined;
    }
  }

  private turnStarted(id: string, h: Held, uuid: string): void {
    const item = h.queued.get(uuid);
    const queued = new Map(h.queued);
    queued.delete(uuid);
    this.update(id, { station: uuid, queued });
    if (item !== undefined) this.emitEvent({ type: 'timeline.items', sessionId: id, items: [item] });
  }

  private itemsArrived(id: string, items: TimelineItem[]): void {
    if (items.some((i) => i.type === 'notice' && i.level === 'error')) this.update(id, { errorShown: true });
    if (items.some((i) => i.type === 'notice' && i.level === 'info' && i.text === 'Interrupted')) this.update(id, { interruptShown: true });
    this.emitEvent({ type: 'timeline.items', sessionId: id, items });
  }

  /** An error result. After an owner interrupt it is the turn ending as asked, not a failure. */
  private driverError(id: string, h: Held, message: string): void {
    this.inits.get(id)?.reject(new Error(ownerMessage(message)));
    if (!h.interrupting) return this.errorNotice(id, message);
    if (!h.interruptShown) {
      const notice: TimelineItem = { type: 'notice', id: `interrupt-${randomUUID()}`, stationUuid: h.station, at: Date.now(), level: 'info', text: 'Interrupted' };
      this.emitEvent({ type: 'timeline.items', sessionId: id, items: [notice] });
    }
    this.stateChanged(id, 'idle');
  }

  private stateChanged(id: string, state: 'running' | 'idle'): void {
    const h = this.held.get(id);
    if (h === undefined) return;
    this.update(id, { lastUsed: Date.now() });
    if (state === 'running') {
      this.clearIdle(id);
      this.update(id, { busy: true, ran: true, errorShown: false, interruptShown: false });
    } else {
      // An idle with no turn behind it (the CLI reports one right after resuming) changes nothing.
      if (!h.ran) return;
      this.releaseQueued(id, h);
      this.update(id, { busy: false, ran: false, interrupting: false, interruptShown: false });
      this.scheduleIdle(id);
    }
    this.touch(id);
  }

  /** Messages folded into the turn that just ended never get their own turn_started: clear `pending`. */
  private releaseQueued(id: string, h: Held): void {
    if (h.queued.size === 0) return;
    this.update(id, { queued: new Map() });
    this.emitEvent({ type: 'timeline.items', sessionId: id, items: [...h.queued.values()] });
  }

  private errorNotice(id: string, raw: string): void {
    const h = this.held.get(id);
    const message = ownerMessage(raw);
    this.failures.set(id, message);
    if (h === undefined || h.errorShown) return this.touch(id);
    this.update(id, { errorShown: true });
    const notice: TimelineItem = { type: 'notice', id: `error-${randomUUID()}`, stationUuid: h.station, at: Date.now(), level: 'error', text: message };
    this.emitEvent({ type: 'timeline.items', sessionId: id, items: [notice] });
    this.touch(id);
  }

  private dropHeld(id: string, h: Held): void {
    if (h.idleTimer !== null) clearTimeout(h.idleTimer);
    this.held.delete(id);
    this.inits.get(id)?.reject(new Error('The session ended before it started.'));
    this.inits.delete(id);
    this.broker.cancelAll(id, 'The session ended.');
    h.session.close();
    this.touch(id);
  }

  private scheduleIdle(id: string): void {
    const h = this.held.get(id);
    if (h === undefined || h.busy || this.broker.pendingFor(id).length > 0) return;
    this.clearIdle(id);
    const timer = setTimeout(() => {
      const current = this.held.get(id);
      if (current !== undefined && !current.busy) this.dropHeld(id, current);
    }, this.idleMs);
    timer.unref();
    this.update(id, { idleTimer: timer });
  }

  private clearIdle(id: string): void {
    const h = this.held.get(id);
    if (h?.idleTimer == null) return;
    clearTimeout(h.idleTimer);
    this.update(id, { idleTimer: null });
  }

  private update(id: string, patch: Partial<Held>): void {
    const h = this.held.get(id);
    if (h !== undefined) this.held.set(id, { ...h, ...patch });
  }

  private permissionRequested(request: PermissionRequest): void {
    this.clearIdle(request.sessionId);
    this.emitEvent({ type: 'permission.requested', request });
    this.touch(request.sessionId);
  }

  private permissionResolved(r: ResolvedEvent): void {
    this.emitEvent({ type: 'permission.resolved', sessionId: r.sessionId, requestId: r.requestId, outcome: r.outcome });
    this.scheduleIdle(r.sessionId);
    this.touch(r.sessionId);
  }

  private touch(id: string): void {
    const index = this.o.index;
    const job = index.get(id) === null && index.track !== undefined ? index.track(id) : index.touch(id);
    job.catch((err: unknown) => console.warn(`[atrium] index touch ${id} failed:`, err));
  }

  private emitEvent(e: ServerEvent): void {
    this.emit('event', e);
  }
}

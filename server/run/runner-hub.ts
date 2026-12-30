/**
 * Owns the sessions Atrium runs: at most one driver per session id (spec §6.5, §14).
 * Streams their items to the browser as `ServerEvent`s ('event'), bridges permissions
 * through the broker, tells the index when `has/busy/pending` change, and closes drivers
 * that sit idle. Implements the index's `HubView`.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DEFAULT_PERMISSION_MODE } from '../../shared/schema';
import type {
  Brief, PermissionDecision, PermissionRequest, ServerEvent, SessionEntry, TimelineItem, TurnActivity,
} from '../../shared/schema';
import { readRegistry, type LiveProc } from '../claude/registry';
import type { DriverEvent, DriverSession, StartOptions } from './driver';
import { RunError } from './errors';
import type { HubFailure } from './hub-failure';
import {
  CRASH_MESSAGE, IDLE_CLOSE_MS, INIT_TIMEOUT_MS, MAX_RUNNING, SHUTDOWN_MESSAGE, deferred, ownerMessage, sleep,
  type CreateInput, type Held, type HubOptions, type Init,
} from './hub-held';
import { descendantPids } from './own-pids';
import { PermissionBroker, pendingOf, type ResolvedEvent } from './permissions';

export {
  CRASH_MESSAGE, DIAGNOSTIC_MESSAGE, IDLE_CLOSE_MS, INIT_TIMEOUT_MS, MAX_RUNNING, SHUTDOWN_MESSAGE, ownerMessage,
} from './hub-held';
export type { CreateInput, HubIndex, HubOptions, HubState, HubTrack } from './hub-held';

export class RunnerHub extends EventEmitter {
  readonly broker = new PermissionBroker();
  private readonly held = new Map<string, Held>();
  private readonly inits = new Map<string, Init>();
  /** Driver errors that ended a session's last turn, kept until the next message (spec §10). */
  private readonly failures = new Map<string, HubFailure>();
  /** Opens in flight per session id: a concurrent continue gets the first one's result. */
  private readonly opening = new Map<string, Promise<void>>();
  /** Sessions the hub already closed (a replaced or orphaned one is closed exactly once). */
  private readonly closed = new WeakSet<DriverSession>();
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

  failed(id: string): HubFailure | null {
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
    // Re-checked with no await before open: parallel creates cannot all pass the first check.
    this.checkCap();
    const init = this.open(id, { cwd: input.cwd, sessionId: id, model: input.model, permissionMode: input.permissionMode ?? DEFAULT_PERMISSION_MODE });
    this.sendNow(id, input.prompt);
    await this.awaitInit(id, init, this.o.initTimeoutMs ?? INIT_TIMEOUT_MS, true);
    return id;
  }

  /** Continue a session; concurrent calls for one id share one open (exactly one driver). */
  continue(id: string): Promise<void> {
    if (this.held.has(id)) return Promise.resolve();
    const inflight = this.opening.get(id);
    if (inflight !== undefined) return inflight;
    const job = this.continueNow(id).finally(() => this.opening.delete(id));
    this.opening.set(id, job);
    return job;
  }

  private async continueNow(id: string): Promise<void> {
    const entry = this.entryOf(id);
    if (await this.otherLive(id)) throw new RunError('live_elsewhere', 'This session is open in another process.');
    if (this.held.has(id)) return;
    this.checkCap();
    this.open(id, { cwd: entry.cwd, resume: id, permissionMode: DEFAULT_PERMISSION_MODE });
  }

  /**
   * Branch a copy of `id` and send it its first message. The message is not optional: the real
   * CLI writes nothing for a fork until it has a turn, so a fork without one cannot be shown.
   */
  async fork(id: string, text: string): Promise<string> {
    const entry = this.entryOf(id);
    this.checkCap();
    const forkId = randomUUID();
    await this.o.state.addAtriumSession(forkId);
    await this.o.onFork?.(id, forkId);
    this.checkCap();
    const init = this.open(forkId, { cwd: entry.cwd, resume: id, fork: true, sessionId: forkId, permissionMode: DEFAULT_PERMISSION_MODE });
    this.sendNow(forkId, text);
    await this.awaitInit(forkId, init, this.o.initTimeoutMs ?? INIT_TIMEOUT_MS, true);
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
    const previous = this.held.get(id);
    if (previous !== undefined) this.dropHeld(id, previous);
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
      turnStartedAt: null, ran: false, interrupting: false, interruptShown: false, lastUsed: Date.now(),
    });
    void this.pump(id, session);
    void this.refreshOwnPids().then(() => this.touch(id));
    this.touch(id);
    // Opened and never sent to (a continue or fork the owner only looked at) still closes when idle.
    this.scheduleIdle(id);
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
      this.beginActivity(id);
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
      else if (!this.closed.has(session)) session.close();
    }
  }

  private handle(id: string, e: DriverEvent): void {
    const h = this.held.get(id);
    if (h === undefined) return;
    switch (e.type) {
      case 'init': return this.initArrived(id);
      case 'items': return this.itemsArrived(id, e.items);
      case 'delta': return this.emitEvent({ type: 'timeline.delta', sessionId: id, itemId: e.itemId, text: e.text });
      case 'activity': return this.activityChanged(id, h, e.activity);
      case 'turn_started': return this.turnStarted(id, h, e.uuid);
      case 'state': return this.stateChanged(id, e.state);
      case 'error': return this.driverError(id, h, e.message);
      case 'closed': return undefined;
    }
  }

  /** The CLI child exists by now: refresh own pids so it is never shown as "also open". */
  private initArrived(id: string): void {
    this.inits.get(id)?.resolve();
    void this.refreshOwnPids().then(() => this.touch(id));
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
      if (h.turnStartedAt === null) this.beginActivity(id);
    } else {
      // An idle with no turn behind it (the CLI reports one right after resuming) changes nothing.
      if (!h.ran) return;
      this.releaseQueued(id, h);
      this.emitEvent({ type: 'session.activity', sessionId: id, activity: null });
      this.update(id, { busy: false, turnStartedAt: null, ran: false, interrupting: false, interruptShown: false });
      this.scheduleIdle(id);
    }
    this.touch(id);
  }

  /** A turn begins: its clock starts, and whatever the last one left on screen goes. */
  private beginActivity(id: string): void {
    const startedAt = Date.now();
    this.update(id, { turnStartedAt: startedAt });
    this.emitEvent({ type: 'session.activity', sessionId: id, activity: { startedAt, thinking: false, outputTokens: 0 } });
  }

  private activityChanged(id: string, h: Held, activity: Omit<TurnActivity, 'startedAt'>): void {
    if (h.turnStartedAt === null) return;
    this.emitEvent({ type: 'session.activity', sessionId: id, activity: { startedAt: h.turnStartedAt, ...activity } });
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
    const stationUuid = h?.station ?? this.o.index.get(id)?.tail.at(-1)?.uuid ?? null;
    this.failures.set(id, { message, stationUuid, at: Date.now() });
    if (h === undefined || h.errorShown) return this.touch(id);
    this.update(id, { errorShown: true });
    const notice: TimelineItem = { type: 'notice', id: `error-${randomUUID()}`, stationUuid: h.station, at: Date.now(), level: 'error', text: message };
    this.emitEvent({ type: 'timeline.items', sessionId: id, items: [notice] });
    this.touch(id);
  }

  private dropHeld(id: string, h: Held): void {
    if (h.idleTimer !== null) clearTimeout(h.idleTimer);
    this.held.delete(id);
    if (h.turnStartedAt !== null) this.emitEvent({ type: 'session.activity', sessionId: id, activity: null });
    this.inits.get(id)?.reject(new Error('The session ended before it started.'));
    this.inits.delete(id);
    this.broker.cancelAll(id, 'The session ended.');
    this.closed.add(h.session);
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

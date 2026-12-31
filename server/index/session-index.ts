import { EventEmitter } from 'node:events';
import type { Stats } from 'node:fs';
import { stat } from 'node:fs/promises';
import { watch, type FSWatcher } from 'chokidar';
import type { Attention, Brief, Build, SessionEntry } from '../../shared/schema';
import { agentEdits } from '../brief/agent-edits';
import type { ReviewNeed } from '../brief/attention';
import { implementingSession, latestDone } from '../build/phases';
import type { BuildChange, BuildStore } from '../build/store';
import { activeChain } from '../claude/chain';
import { findTranscript, projectsDir, registryDir } from '../claude/paths';
import { readRegistry, type LiveProc } from '../claude/registry';
import type { RawEntry } from '../claude/transcript';
import type { Config } from '../config';
import type { HubFailure } from '../run/hub-failure';
import type { AtriumState, StateChange } from '../store/state';
import { buildSession, type LiveInfo, type ToolHint } from './entry';
import { createReader, readOnce, type Reader } from './readers';
import { parseTranscriptPath, scanTranscripts, type TranscriptFile } from './scan';

export const DEBOUNCE_MS = 150;
export const INITIAL_SCAN = 50;
export const REGISTRY_POLL_MS = 5000;
export const RECENT_DIRS_MAX = 20;
const SCAN_CONCURRENCY = 2;
export const READ_CONCURRENCY = 2;
export const DETAIL_LRU = 6;
const HINT_MS = 30_000;
const ATTENTION_ORDER: readonly Attention[] = ['needs_you', 'failed', 'working', 'ready', 'quiet'];

/** What the runner hub tells the index about sessions it holds. */
export type HubView = {
  has(id: string): boolean;
  busy(id: string): boolean;
  pending(id: string): Brief['pending'];
  /** True for a registry pid that is the hub's own child process. */
  ownsPid(pid: number): boolean;
  /** The driver error that stopped the session's last turn, until the next message is sent. */
  failed(id: string): HubFailure | null;
};

const NO_HUB: HubView = {
  has: () => false, busy: () => false, pending: () => null, ownsPid: () => false, failed: () => null,
};

export type ChangedEvent = { entries: SessionEntry[]; removed: string[] };
export type BriefEvent = { sessionId: string; brief: Brief };
export type SessionDetailData = { entry: SessionEntry; brief: Brief; chain: RawEntry[] };
export type ListOptions = { programmatic: boolean; archived: boolean };
export type IndexOptions = {
  now?: () => number;
  registryPollMs?: number;
  /** Builds; without a store no session carries one. */
  builds?: BuildStore;
};

type Sig = { size: number; mtimeMs: number; inputs: string };
/** Everything kept per session: the entry and what is needed to recompute it. `brief` only while retained. */
type Slot = {
  file: TranscriptFile;
  sig: Sig | null;
  entry: SessionEntry | null;
  tool: ToolHint | null;
  brief: Brief | null;
  announced: boolean;
};
type Retained = { reader: Reader; entries: number };

/** Counts for tests and diagnostics: what the index is holding in memory. */
export type IndexStats = { sessions: number; retainedReaders: number; retainedEntries: number; retainedBriefs: number };

class Gate {
  private active = 0;
  private waiting: Array<() => void> = [];
  constructor(private readonly limit: number) {}
  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
    try {
      return await job();
    } finally {
      this.active -= 1;
      this.waiting.shift()?.();
    }
  }
}

/**
 * The always-current list of sessions with attention state. Events:
 * `'changed'` ({ entries, removed }) and `'brief'` ({ sessionId, brief }, only for
 * ids passed to `watchBrief`). Per-session results are cached and recomputed only
 * when the transcript, the registry/hub view, or seen/pin/archive/summary changed.
 */
export class SessionIndex extends EventEmitter {
  private readonly slots = new Map<string, Slot>();
  private readonly retained = new Map<string, Retained>();
  private detailed: string[] = [];
  /** Sessions with a `detail` call under way, and how many: kept until answered, whatever the kept list says. */
  private detailing: ReadonlyMap<string, number> = new Map();
  private readonly gate = new Gate(READ_CONCURRENCY);
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly briefWatch = new Set<string>();
  private flushScheduled = false;
  private readonly changedBatch = new Map<string, SessionEntry>();
  private readonly removedBatch = new Set<string>();
  private watchers: FSWatcher[] = [];
  private procs: LiveProc[] = [];
  private hub: HubView = NO_HUB;
  private queued = new Set<string>();
  private registryDirty = false;
  private debounce: NodeJS.Timeout | null = null;
  private poll: NodeJS.Timeout | null = null;
  private flushing = false;
  private stopped = true;
  private background: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly pollMs: number;
  private readonly onState = (change: StateChange): void => this.stateChanged(change);
  private readonly builds: BuildStore | null;
  private readonly onBuild = (change: BuildChange): void => this.refreshAll(change.sessionIds);

  constructor(
    private readonly config: Pick<Config, 'claudeHome'>,
    private readonly state: AtriumState,
    options: IndexOptions = {},
  ) {
    super();
    this.now = options.now ?? Date.now;
    this.pollMs = options.registryPollMs ?? REGISTRY_POLL_MS;
    this.builds = options.builds ?? null;
  }

  setHubView(view: HubView | null): void {
    this.hub = view ?? NO_HUB;
  }

  /** Re-evaluate one session after the hub's view of it changed (picks up a new transcript too). */
  touch(id: string): Promise<SessionEntry | null> {
    return this.track(id);
  }

  /**
   * Index a session by id now, without waiting for the file watcher: a known id is recomputed,
   * an unknown one is looked up under the projects dir. Null when there is no transcript with
   * stations yet.
   */
  async track(id: string): Promise<SessionEntry | null> {
    if (this.slots.get(id)?.entry != null) return this.refreshId(id);
    const path = await findTranscript(this.config, id);
    if (path === null) return null;
    await this.refreshPath(path);
    return this.get(id);
  }

  /** Resolves when the background part of the initial scan has finished. */
  whenScanned(): Promise<void> {
    return this.background;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.procs = await readRegistry(this.config);
    const files = await scanTranscripts(projectsDir(this.config));
    await this.runPool(files.slice(0, INITIAL_SCAN));
    this.background = this.runPool(files.slice(INITIAL_SCAN));
    this.state.on('changed', this.onState);
    this.builds?.on('changed', this.onBuild);
    await this.startWatchers();
    this.poll = setInterval(() => this.pollTick(), this.pollMs);
    this.poll.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.state.off('changed', this.onState);
    this.builds?.off('changed', this.onBuild);
    if (this.debounce) clearTimeout(this.debounce);
    if (this.poll) clearInterval(this.poll);
    this.debounce = null;
    this.poll = null;
    const closing = this.watchers;
    this.watchers = [];
    await Promise.all(closing.map((w) => w.close()));
    await this.background.catch(() => undefined);
  }

  list(opts: ListOptions): SessionEntry[] {
    const rank = (e: SessionEntry): number => ATTENTION_ORDER.indexOf(e.attention);
    return [...this.slots.values()]
      .flatMap((s) => (s.entry === null ? [] : [s.entry]))
      .filter((e) => (opts.programmatic || e.origin !== 'programmatic') && (opts.archived || !e.archived))
      .sort((a, b) => rank(a) - rank(b) || b.sortAt - a.sortAt || a.id.localeCompare(b.id));
  }

  get(id: string): SessionEntry | null {
    return this.slots.get(id)?.entry ?? null;
  }

  /** Force a recompute now and return the fresh entry (use after changing state). */
  refresh(id: string): Promise<SessionEntry | null> {
    return this.refreshId(id, true);
  }

  async detail(id: string): Promise<SessionDetailData | null> {
    if (!this.slots.has(id)) return null;
    // Held for as long as the call runs: more sessions asked for together than the kept list
    // holds would otherwise push each other out before they were read, and answer "not found".
    this.detailing = new Map([...this.detailing, [id, (this.detailing.get(id) ?? 0) + 1]]);
    this.markDetailed(id);
    try {
      return await this.buildDetail(id);
    } finally {
      const left = (this.detailing.get(id) ?? 1) - 1;
      this.detailing = new Map([...this.detailing].filter(([key]) => key !== id).concat(left > 0 ? [[id, left]] : []));
      this.releaseIfFree(id);
    }
  }

  private async buildDetail(id: string): Promise<SessionDetailData | null> {
    // A known session is never "not found" because its kept parts fell out of step: build, and
    // if a release or an overlapping rebuild left it half kept, build once more.
    for (const force of [!this.isKept(id), true]) {
      const entry = await this.refreshId(id, force);
      const slot = this.slots.get(id);
      const held = this.retained.get(id);
      if (entry === null) return null;
      if (slot?.brief == null || held === undefined) continue;
      const { entries } = await held.reader.read();
      return { entry, brief: slot.brief, chain: activeChain(entries) };
    }
    return null;
  }

  /** Both halves of what a retained session keeps are there: its brief and its transcript reader. */
  private isKept(id: string): boolean {
    return this.slots.get(id)?.brief != null && this.retained.has(id);
  }

  stats(): IndexStats {
    const held = [...this.retained.values()];
    return {
      sessions: this.slots.size,
      retainedReaders: held.length,
      retainedEntries: held.reduce((n, r) => n + r.entries, 0),
      retainedBriefs: [...this.slots.values()].filter((s) => s.brief !== null).length,
    };
  }

  private isRetained(id: string): boolean {
    return this.briefWatch.has(id) || this.detailed.includes(id) || this.detailing.has(id);
  }

  private markDetailed(id: string): void {
    this.detailed = [...this.detailed.filter((x) => x !== id), id];
    const evicted = this.detailed.slice(0, Math.max(0, this.detailed.length - DETAIL_LRU));
    this.detailed = this.detailed.slice(evicted.length);
    evicted.forEach((x) => this.releaseIfFree(x));
  }

  private releaseIfFree(id: string): void {
    if (this.isRetained(id)) return;
    this.retained.delete(id);
    const slot = this.slots.get(id);
    if (slot?.brief) this.slots.set(id, { ...slot, brief: null });
  }

  /**
   * Directories to offer for a new session: where the owner's own sessions worked, newest first,
   * then those of batch runs. Batch runs are many and recent, and would otherwise fill the list
   * with scratch directories nobody starts a session in.
   */
  recentDirs(): string[] {
    const newestFirst = this.list({ programmatic: true, archived: true }).sort((a, b) => b.updatedAt - a.updatedAt);
    const own = newestFirst.filter((e) => e.origin !== 'programmatic');
    const batch = newestFirst.filter((e) => e.origin === 'programmatic');
    return [...new Set([...own, ...batch].map((e) => e.cwd))].slice(0, RECENT_DIRS_MAX);
  }

  watchBrief(id: string): void {
    this.briefWatch.add(id);
    // An id the index does not know costs nothing now; it is built when its transcript appears.
    const slot = this.slots.get(id);
    if (slot !== undefined && !this.isKept(id)) void this.refreshId(id, true);
  }

  unwatchBrief(id: string): void {
    this.briefWatch.delete(id);
    this.releaseIfFree(id);
  }

  // ---- scanning and watching ----

  private async runPool(files: TranscriptFile[]): Promise<void> {
    let next = 0;
    const worker = async (): Promise<void> => {
      while (!this.stopped && next < files.length) {
        const file = files[next];
        next += 1;
        if (file !== undefined) await this.refreshFile(file, false);
      }
    };
    await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, worker));
  }

  private async startWatchers(): Promise<void> {
    const projects = projectsDir(this.config);
    const options = { ignoreInitial: true, persistent: true };
    const onTranscript = (path: string): void => {
      if (parseTranscriptPath(projects, path) !== null) this.queue(path);
    };
    const transcripts = watch(projects, { ...options, depth: 1 })
      .on('addDir', (dir: string) => void this.queueDir(dir))
      .on('add', onTranscript).on('change', onTranscript).on('unlink', onTranscript)
      .on('error', (err) => console.warn('[atrium] projects watcher:', err));
    const registry = watch(registryDir(this.config), { ...options, depth: 0 })
      .on('all', () => this.queueRegistry())
      .on('error', (err) => console.warn('[atrium] registry watcher:', err));
    this.watchers = [transcripts, registry];
    await Promise.all(this.watchers.map((w) => new Promise<void>((resolve) => w.once('ready', () => resolve()))));
  }

  /** A new project dir can receive its first file before it is watched; look inside it. */
  private async queueDir(dir: string): Promise<void> {
    const found = await scanTranscripts(projectsDir(this.config), dir);
    for (const f of found) this.queue(f.path);
  }

  private queue(path: string): void {
    this.queued.add(path);
    this.schedule();
  }

  /** Safety net for missed watcher events and for pids that died without touching their file. */
  private pollTick(): void {
    for (const slot of this.slots.values()) this.queued.add(slot.file.path);
    this.queueRegistry();
    void scanTranscripts(projectsDir(this.config)).then((files) => {
      for (const f of files) if (!this.slots.has(f.id)) this.queue(f.path);
    });
  }

  private queueRegistry(): void {
    this.registryDirty = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.stopped) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.drain(), DEBOUNCE_MS);
  }

  private async drain(): Promise<void> {
    if (this.flushing || this.stopped) return;
    this.flushing = true;
    try {
      const paths = [...this.queued];
      this.queued = new Set();
      const registry = this.registryDirty;
      this.registryDirty = false;
      if (registry) await this.reloadRegistry();
      await Promise.all(paths.map((p) => this.refreshPath(p)));
    } catch (err) {
      console.warn('[atrium] index update failed:', err);
    } finally {
      this.flushing = false;
      if (this.queued.size > 0 || this.registryDirty) this.schedule();
    }
  }

  private async refreshPath(path: string): Promise<void> {
    const parsed = parseTranscriptPath(projectsDir(this.config), path);
    if (parsed === null) return;
    const known = this.slots.get(parsed.id)?.file;
    await this.refreshFile({ id: parsed.id, path, slug: parsed.slug, mtimeMs: known?.mtimeMs ?? 0 }, false);
  }

  private async reloadRegistry(): Promise<void> {
    const before = this.procs;
    this.procs = await readRegistry(this.config);
    const ids = new Set<string>();
    for (const p of [...before, ...this.procs]) {
      if (this.procKey(before, p.sessionId) !== this.procKey(this.procs, p.sessionId)) ids.add(p.sessionId);
    }
    for (const [id, slot] of this.slots) {
      if (slot.tool !== null && slot.entry?.live === 'external') ids.add(id);
    }
    await Promise.all([...ids].map((id) => this.refreshId(id)));
  }

  private procKey(procs: LiveProc[], id: string): string {
    return JSON.stringify(procs.filter((p) => p.sessionId === id).map((p) => [p.pid, p.status]));
  }

  private stateChanged(change: StateChange): void {
    if (change.id !== '' && this.slots.has(change.id)) void this.refreshId(change.id, true);
    // Builds switched on or off: every member gains or loses its build.
    if (change.kind === 'settings') this.refreshAll((this.builds?.list() ?? []).flatMap((b) => b.sessionIds));
  }

  private refreshAll(ids: readonly string[]): void {
    for (const id of ids) if (this.slots.has(id)) void this.refreshId(id, true);
  }

  /** The session's build, while builds are switched on. */
  private buildOf(id: string): Build | null {
    return this.builds !== null && this.state.settings.builds ? this.builds.buildOf(id) : null;
  }

  /** The open findings of the build's last review, when this session is the one they go to. */
  private reviewNeed(build: Build, id: string): ReviewNeed | null {
    const present = (member: string): boolean => member === id || this.slots.get(member)?.entry != null;
    if (build.closedAt !== null || implementingSession(build, present) !== id) return null;
    const last = latestDone(this.builds?.reviewsOf(build.id) ?? []);
    const open = last?.findings.filter((f) => f.state === 'open') ?? [];
    if (last === null || open.length === 0) return null;
    const blockers = open.filter((f) => f.severity === 'blocker').length;
    const majors = open.filter((f) => f.severity === 'major').length;
    return { reviewer: last.reviewer, blockers, majors, others: open.length - blockers - majors };
  }

  // ---- per-session recompute ----

  private refreshId(id: string, force = false): Promise<SessionEntry | null> {
    const slot = this.slots.get(id);
    if (slot === undefined) return Promise.resolve(null);
    return this.refreshFile(slot.file, force);
  }

  /** Serialised per id; returns the current entry (null when none). */
  private refreshFile(file: TranscriptFile, force: boolean): Promise<SessionEntry | null> {
    const previous = this.locks.get(file.id) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.compute(file, force));
    const guarded = run.catch((err) => {
      console.warn(`[atrium] could not index ${file.id}:`, err);
      return this.get(file.id);
    });
    this.locks.set(file.id, guarded);
    void guarded.then(() => {
      if (this.locks.get(file.id) === guarded) this.locks.delete(file.id);
    });
    return guarded;
  }

  private liveOf(id: string): LiveInfo {
    const mine = this.procs.filter((p) => p.sessionId === id);
    if (this.hub.has(id)) {
      const other = mine.find((p) => !this.hub.ownsPid(p.pid));
      return { live: 'atrium', busy: this.hub.busy(id), ...(other && { alsoOpenPid: other.pid }) };
    }
    const proc = mine[0];
    if (proc === undefined) return { live: 'none', busy: false };
    return { live: 'external', busy: proc.busy, externalPid: proc.pid };
  }

  private inputsKey(id: string, tool: ToolHint | null, live: LiveInfo): string {
    const hint = live.live === 'external' && tool !== null && this.now() - tool.at > HINT_MS;
    const pending = live.live === 'atrium' ? this.hub.pending(id) : null;
    return JSON.stringify([live, pending, hint, this.hub.failed(id)]);
  }

  private async compute(file: TranscriptFile, force: boolean): Promise<SessionEntry | null> {
    const slot = this.slots.get(file.id) ?? { file, sig: null, entry: null, tool: null, brief: null, announced: false };
    let st;
    try {
      st = await stat(file.path);
    } catch {
      return this.drop(file.id, slot);
    }
    const live = this.liveOf(file.id);
    const inputs = this.inputsKey(file.id, slot.tool, live);
    const sig = slot.sig;
    if (!force && sig && sig.size === st.size && sig.mtimeMs === st.mtimeMs && sig.inputs === inputs) {
      return slot.entry;
    }
    return this.gate.run(() => this.rebuild(file, slot, st, live));
  }

  private readerFor(id: string, path: string, size: number): Reader {
    if (!this.isRetained(id)) return { read: () => readOnce(path, size) };
    const held = this.retained.get(id)?.reader ?? createReader(path, size);
    this.retained.set(id, { reader: held, entries: this.retained.get(id)?.entries ?? 0 });
    return held;
  }

  private async rebuild(file: TranscriptFile, slot: Slot, st: Stats, live: LiveInfo): Promise<SessionEntry | null> {
    const read = await this.readerFor(file.id, file.path, st.size).read();
    if (read.missing) return this.drop(file.id, slot);
    // Kept only with its reader: a rebuild that began before the session was retained read the
    // file once and holds no reader, and a brief without one cannot be served (see `detail`).
    const kept = this.isRetained(file.id) && this.retained.has(file.id);
    const build = this.buildOf(file.id);
    const buildView = build === null ? null : (this.builds?.entryView(build.id) ?? null);
    // Only a kept brief shows files, so only then are the subagent transcripts read; a build
    // member's are read as well, since a subagent's edits are evidence that the build began.
    const edits = kept || build !== null ? await agentEdits(file.path, file.id) : undefined;
    const built = buildSession({
      id: file.id,
      slug: file.slug,
      mtimeMs: st.mtimeMs,
      birthtimeMs: st.birthtimeMs,
      entries: read.entries,
      unreadable: read.unreadable,
      seenUuid: this.state.seenOf(file.id)?.stationUuid ?? null,
      seenAt: this.state.seenOf(file.id)?.at ?? null,
      watchingSince: this.state.watchingSince,
      markedUnseen: this.state.isMarkedUnseen(file.id),
      keepingSince: this.state.keepingSince,
      kept: this.state.isKept(file.id),
      placement: this.state.placementOf(file.id),
      originAtrium: this.state.isAtriumSession(file.id),
      live,
      pending: live.live === 'atrium' ? this.hub.pending(file.id) : null,
      failed: this.hub.failed(file.id),
      summary: await this.state.summaryOf(file.id),
      pinned: this.state.isPinned(file.id),
      archived: this.state.isArchived(file.id),
      now: this.now(),
      ...(edits !== undefined && { agentEdits: edits }),
      ...(buildView !== null && { build: buildView }),
      ...(build !== null && { review: this.reviewNeed(build, file.id) }),
    });
    const held = this.retained.get(file.id);
    if (held !== undefined) this.retained.set(file.id, { ...held, entries: read.entries.length });
    if (built === null) {
      if (slot.entry === null) return this.drop(file.id, slot);
      // A listed session whose file is still there but reads as empty (caught mid-rewrite) stays as it was.
      this.slots.set(file.id, { ...slot, sig: { size: st.size, mtimeMs: st.mtimeMs, inputs: this.inputsKey(file.id, slot.tool, live) } });
      return slot.entry;
    }
    if (built.entry.attention !== 'quiet' && built.entry.origin !== 'programmatic' && !this.state.isKept(file.id)) {
      void this.state.keep(file.id).catch((err: unknown) => console.warn(`[atrium] could not keep ${file.id} on the list:`, err));
    }
    if (build !== null) {
      void this.builds?.observe(file.id, built.brief).catch((err: unknown) => console.warn(`[atrium] build evidence for ${file.id}:`, err));
    }
    const next: Slot = {
      file: { ...file, mtimeMs: st.mtimeMs },
      sig: { size: st.size, mtimeMs: st.mtimeMs, inputs: this.inputsKey(file.id, built.tool, live) },
      entry: built.entry,
      tool: built.tool,
      brief: kept ? built.brief : null,
      announced: slot.announced,
    };
    if (this.briefWatch.has(file.id)) this.emit('brief', { sessionId: file.id, brief: built.brief } satisfies BriefEvent);
    return this.publish(file.id, next);
  }

  private publish(id: string, slot: Slot): SessionEntry | null {
    if (slot.entry === null) return this.drop(id, slot);
    // A member seen for the first time may be the one its build's findings go to: the others are asked again.
    if (this.slots.get(id)?.entry == null) {
      const siblings = this.buildOf(id)?.sessionIds.filter((s) => s !== id) ?? [];
      if (siblings.length > 0) setImmediate(() => this.refreshAll(siblings));
    }
    this.slots.set(id, { ...slot, announced: true });
    this.changedBatch.set(id, slot.entry);
    this.removedBatch.delete(id);
    this.scheduleFlush();
    return slot.entry;
  }

  private drop(id: string, slot: Slot): null {
    this.retained.delete(id);
    // Its build's findings may now belong to another member.
    const siblings = slot.entry === null ? [] : (this.buildOf(id)?.sessionIds.filter((s) => s !== id) ?? []);
    if (siblings.length > 0) setImmediate(() => this.refreshAll(siblings));
    if (slot.announced) {
      this.changedBatch.delete(id);
      this.removedBatch.add(id);
      this.scheduleFlush();
      this.slots.delete(id);
    } else {
      this.slots.set(id, { file: slot.file, sig: null, entry: null, tool: null, brief: null, announced: false });
    }
    return null;
  }

  private scheduleFlush(): void {
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    setImmediate(() => {
      this.flushScheduled = false;
      const entries = [...this.changedBatch.values()];
      const removed = [...this.removedBatch];
      this.changedBatch.clear();
      this.removedBatch.clear();
      if (entries.length > 0 || removed.length > 0) this.emit('changed', { entries, removed } satisfies ChangedEvent);
    });
  }
}

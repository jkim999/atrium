/** The runner hub's limits, owner-facing messages and per-session record (see runner-hub.ts). */
import type { PermissionMode, SessionEntry, TimelineItem } from '../../shared/schema';
import type { LiveProc } from '../claude/registry';
import type { AgentDriver, CanvasToolDef, DriverSession } from './driver';

export const IDLE_CLOSE_MS = 30 * 60_000;
export const MAX_RUNNING = 12;
export const INIT_TIMEOUT_MS = 30_000;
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
  registry?: () => Promise<LiveProc[]>;
  childPids?: () => Promise<Set<number>>;
  /** Runs before a fork starts: carry over what Atrium keeps per session (its canvas). */
  onFork?: (sourceId: string, forkId: string) => Promise<void>;
};

export type CreateInput = { cwd: string; prompt: string; model?: string; permissionMode?: PermissionMode };

export type Held = {
  session: DriverSession;
  busy: boolean;
  station: string | null;
  queued: ReadonlyMap<string, TimelineItem>;
  errorShown: boolean;
  idleTimer: NodeJS.Timeout | null;
  /** When the current turn began; null between turns. */
  turnStartedAt: number | null;
  /** A `state: running` was seen since the last idle (an idle before any turn means nothing). */
  ran: boolean;
  /** The owner asked to interrupt the current turn; its error result is not a failure. */
  interrupting: boolean;
  /** An "Interrupted" notice was already streamed for the current turn. */
  interruptShown: boolean;
  /** Last time the session was opened, sent to, or changed state (for making room at the cap). */
  lastUsed: number;
};
export type Init = { promise: Promise<void>; resolve(): void; reject(err: Error): void };

export function deferred(): Init {
  let resolve = (): void => undefined;
  let reject = (_err: Error): void => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms).unref());


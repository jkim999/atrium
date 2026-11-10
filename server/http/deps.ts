import type { Config } from '../config';
import type { SessionIndex } from '../index/session-index';
import type { RunnerHub } from '../run/runner-hub';
import type { AtriumState } from '../store/state';
import type { PermissionRequest, Visual } from '../../shared/schema';

/** What the session routes read from the run hub (Task 6 widens this). */
export interface HubLike {
  pendingPermissions(sessionId: string): PermissionRequest[];
}

/** What the session routes read from the canvas store (Task 7 widens this). */
export interface CanvasLike {
  list(sessionId: string): Promise<{ visuals: Visual[]; unreadable: { id: string; raw: string }[] }>;
}

/** The summary service (Task 8 widens this; no read route calls it yet). */
export type SummarizerLike = object;

export type RenameFn = (sessionId: string, title: string) => Promise<void>;

export type AppDeps = {
  config: Config;
  token: string;
  state: AtriumState;
  index: SessionIndex;
  /** Directory of the built web app; defaults to `<repo>/dist/web`. */
  webRoot?: string;
  /** Accept the Vite dev server's Host/Origin. Defaults to `NODE_ENV !== 'production'`. */
  dev?: boolean;
  /** Renames a session for the terminal too. Defaults to the Agent SDK's `renameSession`. */
  rename?: RenameFn;
  hub?: HubLike;
  /** Runs sessions (Task 6); the run routes answer 503 without it. */
  runner?: RunnerHub;
  canvas?: CanvasLike;
  summarizer?: SummarizerLike;
};

import type { Summarizer } from '../brief/summarizer';
import type { BuildStore } from '../build/store';
import type { ReviewService } from '../review/service';
import type { CanvasStore } from '../canvas/store';
import type { Config } from '../config';
import type { SessionIndex } from '../index/session-index';
import type { RunnerHub } from '../run/runner-hub';
import type { AtriumState } from '../store/state';
import type { Sockets } from './ws';
import type { PermissionRequest, Visual } from '../../shared/schema';

/** What the session routes read from the run hub (Task 6 widens this). */
export interface HubLike {
  pendingPermissions(sessionId: string): PermissionRequest[];
}

/** What the session routes read from the canvas store (Task 7 widens this). */
export interface CanvasLike {
  list(sessionId: string): Promise<{ visuals: Visual[]; unreadable: { id: string; raw: string }[] }>;
}

/** The summary service: the summary route and the detail route's auto-summary call it. */
export type SummarizerLike = Pick<Summarizer, 'request'>;

export type RenameFn = (sessionId: string, title: string) => Promise<void>;

export type AppDeps = {
  config: Config;
  token: string;
  state: AtriumState;
  index: SessionIndex;
  /** Directory of the built web app; defaults to `<repo>/dist/web`. */
  webRoot?: string;
  /** Accept the Vite dev server's Host/Origin. Defaults to `ATRIUM_DEV === '1'`. */
  dev?: boolean;
  /** Renames a session for the terminal too. Defaults to the Agent SDK's `renameSession`. */
  rename?: RenameFn;
  hub?: HubLike;
  /** Runs sessions (Task 6); the run routes answer 503 without it. */
  runner?: RunnerHub;
  /** Read side for the detail route; defaults to `canvasStore.listAll` when a store is given. */
  canvas?: CanvasLike;
  /** The canvas store; with `runner`, enables the canvas routes and `visual.changed` pushes. */
  canvasStore?: CanvasStore;
  summarizer?: SummarizerLike;
  /** Builds and reviews; the build routes exist only when both are given. */
  builds?: BuildStore;
  reviews?: ReviewService;
  /** The WebSocket hub; created by `createApp` when not given. */
  sockets?: Sockets;
};

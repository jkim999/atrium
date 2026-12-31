import { existsSync, realpathSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getRequestListener } from '@hono/node-server';
import { homedir } from 'node:os';
import { BackgroundSummaries } from './brief/background-summaries';
import { Summarizer } from './brief/summarizer';
import { BuildStore } from './build/store';
import { appendCustomTitle } from './claude/rename';
import { CANVAS_GUIDE } from './canvas/guide';
import { CanvasStore } from './canvas/store';
import { canvasTools } from './canvas/tools';
import { loadConfig, type Config } from './config';
import { DEFAULT_WEB_ROOT, createApp, createSockets } from './http/app';
import { alreadyRunning, openInBrowser, shouldOpen } from './launch';
import { ensureToken } from './http/auth';
import type { AppDeps } from './http/deps';
import { connectBuilds } from './http/routes-builds';
import { connectRunner } from './http/routes-run';
import type { Sockets } from './http/ws';
import { SessionIndex, type ChangedEvent } from './index/session-index';
import type { Reviewers } from './review/reviewer';
import { reviewersFor } from './review/reviewers';
import { ReviewService } from './review/service';
import type { AgentDriver } from './run/driver';
import { FakeDriver } from './run/fake-driver';
import { RunnerHub, type HubOptions } from './run/runner-hub';
import { SdkDriver } from './run/sdk-driver';
import { isTestRuntime } from './run/real-sdk-guard';
import { adoptOldHome } from './store/old-home';
import { SimulState } from './store/state';

const LOOPBACK = '127.0.0.1';

export type ServerOptions = Partial<Pick<AppDeps, 'webRoot' | 'dev' | 'rename' | 'hub' | 'canvas' | 'summarizer'>> & {
  /** Registry poll interval of the session index (tests use a short one). */
  registryPollMs?: number;
  /** Driver for running sessions; defaults from `config.driver` (`sdk` or `fake`). */
  driver?: AgentDriver;
  /** Runner hub tuning and canvas tools (Task 7 passes `toolsFor` / `systemAppend`). */
  run?: Partial<Omit<HubOptions, 'driver' | 'index' | 'state' | 'claudeHome'>>;
  /** Summarise idle sessions the owner has not opened (on for the real process, off in tests). */
  backgroundSummaries?: boolean;
  /** Reviewers for builds; default from `config.driver` (scripted ones with the fake driver). */
  reviewers?: Reviewers;
  /** Time limit of one review (tests use a short one). */
  reviewTimeoutMs?: number;
};

export type RunningServer = {
  /** Base URL, e.g. `http://127.0.0.1:4317` (no token). */
  url: string;
  /** URL to open in a browser: `url` plus `/?t=<token>`. */
  launchUrl: string;
  token: string;
  port: number;
  close(): Promise<void>;
  /** The live parts, for tests and for later tasks that extend `startServer`. */
  state: SimulState;
  index: SessionIndex;
  runner: RunnerHub;
  canvas: CanvasStore;
  summarizer: Summarizer;
  builds: BuildStore;
  reviews: ReviewService;
  sockets: Sockets;
  server: Server;
};

function defaultDriver(config: Config): AgentDriver {
  return config.driver === 'fake' ? new FakeDriver({ claudeHome: config.claudeHome }) : new SdkDriver();
}

/**
 * The SDK's renameSession works on its own Claude home; for any other home (the fake driver, a
 * custom SIMUL_CLAUDE_HOME) Simul writes the same custom-title line itself.
 */
function defaultRename(config: Config): AppDeps['rename'] {
  const sdkHome = config.driver === 'sdk' && config.claudeHome === join(homedir(), '.claude');
  return sdkHome ? undefined : (id, title) => appendCustomTitle(config, id, title);
}

type StaleWatch = { index: SessionIndex; builds: BuildStore; reviews: ReviewService; state: SimulState };

/**
 * A review goes stale when the code moves on. That is checked when a member session stops working
 * (it may have just edited files), and running reviews are stopped when builds are switched off.
 */
function watchForStaleReviews({ index, builds, reviews, state }: StaleWatch): () => void {
  const working = new Set<string>();
  const onChanged = (e: ChangedEvent): void => {
    for (const entry of e.entries) {
      const was = working.has(entry.id);
      if (entry.attention === 'working' || entry.running !== undefined) working.add(entry.id);
      else working.delete(entry.id);
      const build = was && !working.has(entry.id) && state.settings.builds ? builds.buildOf(entry.id) : null;
      if (build !== null) void reviews.refreshOutdated(build.id).catch(() => undefined);
    }
    for (const id of e.removed) working.delete(id);
  };
  const onState = (change: { kind: string }): void => {
    if (change.kind === 'settings' && !state.settings.builds) reviews.cancelAll();
  };
  index.on('changed', onChanged);
  state.on('changed', onState);
  return () => {
    index.off('changed', onChanged);
    state.off('changed', onState);
  };
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host: LOOPBACK }, () => {
      server.off('error', reject);
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : port);
    });
  });
}

function closeHttp(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

/** Start the index and the HTTP/WebSocket server on 127.0.0.1. Port 0 picks a free port. */
export async function startServer(
  overrides: Partial<Config> = {},
  options: ServerOptions = {},
): Promise<RunningServer> {
  const config: Config = { ...loadConfig(), ...overrides };
  const token = await ensureToken(config.simulHome);
  const state = new SimulState(config.simulHome);
  await state.load();
  const builds = new BuildStore(config.simulHome);
  await builds.load();
  const index = new SessionIndex(config, state, { registryPollMs: options.registryPollMs, builds });
  await index.start();
  const driver = options.driver ?? defaultDriver(config);
  const canvas = new CanvasStore(config.simulHome);
  const runner = new RunnerHub({
    toolsFor: (sessionIdRef) => canvasTools(canvas, sessionIdRef),
    systemAppend: CANVAS_GUIDE,
    onFork: async (sourceId, forkId) => {
      await canvas.copyTo(sourceId, forkId);
      // A fork carries on its source's work: it joins the same build.
      const build = builds.buildOf(sourceId);
      if (build !== null) await builds.setMember(build.id, forkId, true);
    },
    ...options.run,
    driver,
    index,
    state,
    claudeHome: config.claudeHome,
  });
  index.setHubView(runner);
  const sockets = createSockets(token, index);
  const buildPush = connectBuilds(builds, sockets, index);
  const reviews = new ReviewService({
    store: builds,
    reviewers: options.reviewers ?? reviewersFor(config),
    enabled: () => state.settings.builds,
    onActivity: buildPush.activity,
    ...(options.reviewTimeoutMs !== undefined && { timeoutMs: options.reviewTimeoutMs }),
    log: (line) => console.info(`[simul] ${line}`),
  });
  const stopReviewWatch = watchForStaleReviews({ index, builds, reviews, state });
  const summarizer = new Summarizer({ oneShot: (o) => driver.oneShot(o), state, index, sockets });
  const background = new BackgroundSummaries({ index, state, summarizer: options.summarizer ?? summarizer });
  if (options.backgroundSummaries === true) background.start();

  const server = createServer();
  let port: number;
  try {
    port = await listen(server, config.port);
  } catch (err) {
    await index.stop();
    throw err;
  }
  const { app, attachWs } = createApp({
    config: { ...config, port },
    token,
    state,
    index,
    webRoot: options.webRoot,
    dev: options.dev,
    rename: options.rename ?? defaultRename(config),
    hub: options.hub ?? runner,
    runner,
    canvas: options.canvas,
    canvasStore: canvas,
    summarizer: options.summarizer ?? summarizer,
    builds,
    reviews,
    sockets,
  });
  server.on('request', getRequestListener(app.fetch));
  attachWs(server);
  const disconnect = sockets.connectIndex(index);
  const disconnectRunner = connectRunner(runner, sockets);

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      background.stop();
      stopReviewWatch();
      reviews.shutdown();
      buildPush.disconnect();
      runner.shutdown();
      disconnectRunner();
      disconnect();
      await index.stop();
      await sockets.close();
      await closeHttp(server);
    })();
    return closing;
  };
  const url = `http://${LOOPBACK}:${port}`;
  return {
    url, launchUrl: `${url}/?t=${token}`, token, port, close, state, index, runner, canvas, summarizer, builds, reviews, sockets, server,
  };
}

function isEntryModule(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

async function run(): Promise<void> {
  if (!isTestRuntime() && (await adoptOldHome())) console.warn('simul: moved ~/.atrium to ~/.simul');
  const config = loadConfig();
  let running: RunningServer;
  const open = shouldOpen(process.env, process.stdout);
  try {
    running = await startServer(config, { backgroundSummaries: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
      console.error('simul: failed to start', err);
      process.exit(1);
    }
    // The port is taken. By a Simul on this same home? Then that is the one to use.
    const token = await ensureToken(config.simulHome);
    if (await alreadyRunning(config.port, token)) {
      const launchUrl = `http://${LOOPBACK}:${config.port}/?t=${token}`;
      console.log(`Simul is already running: ${launchUrl}`);
      if (open) openInBrowser(launchUrl);
      process.exit(0);
    }
    console.error(`Port ${config.port} is in use by something else. Set SIMUL_PORT to another port.`);
    process.exit(1);
  }
  if (!existsSync(join(DEFAULT_WEB_ROOT, 'index.html'))) {
    console.error('Web app not built (dist/web/index.html missing). Run: npm run build');
  }
  console.log(`Simul: ${running.launchUrl}`);
  if (open) openInBrowser(running.launchUrl);
  const stop = (): void => {
    void running.close().then(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (isEntryModule()) {
  run().catch((err: unknown) => {
    console.error('simul: failed to start', err);
    process.exit(1);
  });
}


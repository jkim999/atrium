import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { ZodError } from 'zod';
import { isDevMode } from './auth';
import type { AppDeps } from './deps';
import { HttpError, fail } from './envelope';
import { registerProofRoute } from './proof';
import { registerBuildRoutes } from './routes-builds';
import { registerCanvasRoutes } from './routes-canvas';
import { hubCall, registerRunRoutes } from './routes-run';
import { registerSessionRoutes } from './routes-sessions';
import { registerSummaryRoutes } from './routes-summary';
import { installGuards } from './security';
import { registerStaticRoutes } from './static';
import { Sockets } from './ws';
import { attachUpgrade } from './upgrade';

export type { AppDeps, CanvasLike, HubLike, RenameFn, SummarizerLike } from './deps';

export const DEFAULT_WEB_ROOT = fileURLToPath(new URL('../../dist/web', import.meta.url));

export type CreatedApp = { app: Hono; attachWs(server: Server): void; sockets: Sockets };

function logError(context: string, err: unknown): void {
  console.error(`atrium: ${context}`, err);
}

/**
 * Build the Hono app. Each route group lives in its own file as `register<Name>Routes(app, deps)`;
 * later tasks add their group to ROUTE_GROUPS below (Task 6: Run, 7: Canvas, 8: Summary) and receive
 * their dependency through the optional fields of `AppDeps`.
 */
export function createApp(deps: AppDeps): CreatedApp {
  const dev = deps.dev ?? isDevMode();
  const app = new Hono();
  installGuards(app, { port: deps.config.port, dev, token: deps.token });
  app.onError(handleError);
  app.notFound((c) => fail(c, 404, 'not_found', 'Not found.'));
  const sockets = deps.sockets ?? createSockets(deps.token, deps.index);
  for (const register of ROUTE_GROUPS) register(app, deps);
  registerOptionalRoutes(app, deps, sockets);
  registerProofRoute(app, deps.token);
  registerStaticRoutes(app, deps.webRoot ?? DEFAULT_WEB_ROOT);
  return {
    app,
    sockets,
    attachWs: (server) => attachUpgrade(server, sockets, deps.config.port, dev),
  };
}

/** The WebSocket hub; subscribing to a session keeps its brief watched in the index. */
export function createSockets(token: string, index: AppDeps['index']): Sockets {
  return new Sockets({
    token,
    onSubscribe: (id) => index.watchBrief(id),
    onUnsubscribe: (id) => index.unwatchBrief(id),
    log: logError,
  });
}

/** Canvas and summary routes exist only when their services were given. */
function registerOptionalRoutes(app: Hono, deps: AppDeps, sockets: Sockets): void {
  const { runner, canvasStore, summarizer } = deps;
  if (summarizer !== undefined) registerSummaryRoutes(app, { summarizer, index: deps.index });
  if (deps.builds !== undefined && deps.reviews !== undefined) {
    registerBuildRoutes(app, { builds: deps.builds, reviews: deps.reviews, index: deps.index, state: deps.state, runner });
  }
  if (canvasStore === undefined || runner === undefined) return;
  registerCanvasRoutes(app, {
    canvas: canvasStore,
    hub: { has: (id) => runner.has(id), send: (id, text) => hubCall(() => runner.send(id, text)) },
    sockets,
    known: (id) => deps.index.get(id) !== null,
  });
}

export type RouteRegistrar = (app: Hono, deps: AppDeps) => void;

/** Route groups, registered in order. Add new groups here. */
const ROUTE_GROUPS: readonly RouteRegistrar[] = [registerSessionRoutes, registerRunRoutes];

function handleError(err: Error, c: Parameters<typeof fail>[0]): Response {
  if (err instanceof HttpError) return fail(c, err.status, err.code, err.message);
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const where = issue && issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    return fail(c, 400, 'bad_request', `${where}${issue?.message ?? 'Invalid request.'}`);
  }
  logError(`${c.req.method} ${c.req.path} failed`, err);
  return fail(c, 500, 'internal', 'Internal server error.');
}

import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { ZodError } from 'zod';
import { isDevMode } from './auth';
import type { AppDeps } from './deps';
import { HttpError, fail } from './envelope';
import { registerRunRoutes } from './routes-run';
import { registerSessionRoutes } from './routes-sessions';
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
  for (const register of ROUTE_GROUPS) register(app, deps);
  registerStaticRoutes(app, deps.webRoot ?? DEFAULT_WEB_ROOT);

  const sockets = new Sockets({
    token: deps.token,
    onSubscribe: (id) => deps.index.watchBrief(id),
    onUnsubscribe: (id) => deps.index.unwatchBrief(id),
    log: logError,
  });
  return {
    app,
    sockets,
    attachWs: (server) => attachUpgrade(server, sockets, deps.config.port, dev),
  };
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

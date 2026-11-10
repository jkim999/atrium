import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import type { Hono } from 'hono';
import {
  CreateSessionBodySchema, PermissionDecisionSchema, SendMessageBodySchema, type ServerEvent, type SessionEntry,
} from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import type { SessionIndex } from '../index/session-index';
import { RunError } from '../run/errors';
import type { RunnerHub } from '../run/runner-hub';
import type { AppDeps } from './deps';
import { HttpError, ok, parseBody } from './envelope';
import type { Sockets } from './ws';

export const INDEX_WAIT_MS = 10_000;
const INDEX_POLL_MS = 50;

function sessionIdParam(raw: string): string {
  if (!SESSION_ID_RE.test(raw)) throw new HttpError(400, 'bad_id', 'Session id is not valid.');
  return raw;
}

function runnerOf(deps: AppDeps): RunnerHub {
  if (deps.runner === undefined) throw new HttpError(503, 'no_runner', 'Running sessions is not available.');
  return deps.runner;
}

/** Run a hub call, turning its refusals into HTTP errors. */
async function hubCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof RunError) throw new HttpError(err.status, err.code, err.message);
    throw err;
  }
}

async function directoryOf(cwd: string): Promise<string> {
  const path = resolve(cwd);
  const isDir = isAbsolute(cwd) ? await stat(path).then((s) => s.isDirectory(), () => false) : false;
  if (!isDir) throw new HttpError(400, 'bad_cwd', 'The directory does not exist.');
  return path;
}

/** The index picks a new transcript up from the file watcher; wait for it, then recompute. */
async function indexedEntry(index: SessionIndex, id: string): Promise<SessionEntry> {
  const deadline = Date.now() + INDEX_WAIT_MS;
  while (index.get(id) === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, INDEX_POLL_MS));
  const entry = index.get(id) === null ? null : await index.refresh(id);
  if (entry === null) throw new HttpError(504, 'not_indexed', 'The session started but is not indexed yet.');
  return entry;
}

export function registerRunRoutes(app: Hono, deps: AppDeps): void {
  const { index } = deps;

  app.post('/api/sessions', async (c) => {
    const runner = runnerOf(deps);
    const body = await parseBody(c, CreateSessionBodySchema);
    const cwd = await directoryOf(body.cwd);
    const id = await hubCall(() => runner.create({ ...body, cwd }));
    return ok(c, await indexedEntry(index, id));
  });

  app.post('/api/sessions/:id/messages', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    const body = await parseBody(c, SendMessageBodySchema);
    return ok(c, await hubCall(() => runnerOf(deps).send(id, body.text)));
  });

  app.post('/api/sessions/:id/continue', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    await hubCall(() => runnerOf(deps).continue(id));
    return ok(c, await index.refresh(id));
  });

  app.post('/api/sessions/:id/fork', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    const forkId = await hubCall(() => runnerOf(deps).fork(id));
    return ok(c, { id: forkId });
  });

  app.post('/api/sessions/:id/interrupt', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    await hubCall(() => runnerOf(deps).interrupt(id));
    return ok(c, {});
  });

  app.post('/api/permissions/:requestId', async (c) => {
    const body = await parseBody(c, PermissionDecisionSchema);
    if (!runnerOf(deps).resolvePermission(c.req.param('requestId'), body)) {
      throw new HttpError(404, 'no_such_request', 'This request is no longer waiting for an answer.');
    }
    return ok(c, {});
  });
}

/** Forward the hub's events: timeline to the session's subscribers, permissions to everyone. */
export function connectRunner(runner: RunnerHub, sockets: Sockets): () => void {
  const forward = (e: ServerEvent): void => {
    if (e.type === 'timeline.items' || e.type === 'timeline.delta') sockets.toSession(e.sessionId, e);
    else sockets.broadcast(e);
  };
  runner.on('event', forward);
  return () => runner.off('event', forward);
}

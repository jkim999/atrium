import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import type { Hono } from 'hono';
import {
  CreateSessionBodySchema, ForkBodySchema, PermissionDecisionSchema, SendMessageBodySchema, type ServerEvent, type SessionEntry,
} from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import type { SessionIndex } from '../index/session-index';
import { RunError } from '../run/errors';
import type { RunnerHub } from '../run/runner-hub';
import type { AppDeps } from './deps';
import { HttpError, ok, parseBody } from './envelope';
import { defaultRename } from './routes-sessions';
import type { Sockets } from './ws';

export const INDEX_WAIT_MS = 10_000;
const INDEX_POLL_MS = 25;

function sessionIdParam(raw: string): string {
  if (!SESSION_ID_RE.test(raw)) throw new HttpError(400, 'bad_id', 'Session id is not valid.');
  return raw;
}

function runnerOf(deps: AppDeps): RunnerHub {
  if (deps.runner === undefined) throw new HttpError(503, 'no_runner', 'Running sessions is not available.');
  return deps.runner;
}

/** Run a hub call, turning its refusals into HTTP errors. */
export async function hubCall<T>(fn: () => Promise<T>): Promise<T> {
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

/**
 * Index a session the hub just started, without waiting for the file watcher. The first transcript
 * line may land a moment after the driver starts, so retry briefly. The answer is navigable at once.
 */
async function indexedEntry(index: SessionIndex, id: string): Promise<SessionEntry> {
  const deadline = Date.now() + INDEX_WAIT_MS;
  for (;;) {
    const entry = await index.track(id);
    if (entry !== null) return entry;
    if (Date.now() >= deadline) throw new HttpError(504, 'not_indexed', 'The session started but is not indexed yet.');
    await new Promise((r) => setTimeout(r, INDEX_POLL_MS));
  }
}

/** The owner just started (or forked) this session in front of them: nothing in it is unseen. */
async function seenByOwner(deps: AppDeps, entry: SessionEntry): Promise<SessionEntry> {
  const last = entry.tail.at(-1);
  if (last === undefined) return entry;
  await deps.state.markSeen(entry.id, last.uuid);
  return (await deps.index.refresh(entry.id)) ?? entry;
}

const FORK_MARK = ' (fork)';
const TITLE_MAX = 200;

/** A fork's title: its source's, marked once, so the two can be told apart on the Network. */
export function forkTitle(source: string): string {
  const base = source.endsWith(FORK_MARK) ? source.slice(0, -FORK_MARK.length) : source;
  return `${base.slice(0, TITLE_MAX - FORK_MARK.length)}${FORK_MARK}`;
}

/** Name the fork after its source. The fork itself has started; a title that cannot be written is only logged. */
async function titleFork(deps: AppDeps, forkId: string, source: string | undefined): Promise<void> {
  if (source === undefined || source.trim() === '') return;
  try {
    await (deps.rename ?? defaultRename)(forkId, forkTitle(source));
  } catch (err) {
    console.warn('atrium: the fork started but could not be titled', err);
  }
}

export function registerRunRoutes(app: Hono, deps: AppDeps): void {
  const { index } = deps;

  app.post('/api/sessions', async (c) => {
    const runner = runnerOf(deps);
    const body = await parseBody(c, CreateSessionBodySchema);
    const cwd = await directoryOf(body.cwd);
    const id = await hubCall(() => runner.create({ ...body, cwd }));
    return ok(c, await seenByOwner(deps, await indexedEntry(index, id)));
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
    const body = await parseBody(c, ForkBodySchema);
    const source = index.get(id)?.title;
    const forkId = await hubCall(() => runnerOf(deps).fork(id, body.text));
    const entry = await indexedEntry(index, forkId);
    await titleFork(deps, forkId, source);
    return ok(c, await seenByOwner(deps, (await index.refresh(forkId)) ?? entry));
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
    if (e.type === 'timeline.items' || e.type === 'timeline.delta' || e.type === 'session.activity') sockets.toSession(e.sessionId, e);
    else sockets.broadcast(e);
  };
  runner.on('event', forward);
  return () => runner.off('event', forward);
}

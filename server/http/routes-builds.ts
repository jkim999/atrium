/** Builds and their reviews (spec §7). Registered only when the build store and the review service are given. */
import type { Hono } from 'hono';
import {
  BuildSessionBodySchema, CreateBuildBodySchema, PatchBuildBodySchema, PatchFindingBodySchema, SendFindingsBodySchema,
  StartReviewBodySchema, type BuildView, type ServerEvent, type SessionEntry,
} from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import { GitError, defaultBaseRef, resolveRef } from '../build/git';
import { BuildStoreError, type BuildChange, type BuildStore } from '../build/store';
import type { SessionIndex } from '../index/session-index';
import { findingsMessage } from '../review/prompt';
import { BUILDS_OFF, ReviewError, type ReviewActivity, type ReviewService } from '../review/service';
import type { RunnerHub } from '../run/runner-hub';
import type { AtriumState } from '../store/state';
import { HttpError, ok, parseBody } from './envelope';
import { hubCall } from './routes-run';
import type { Sockets } from './ws';

export const ACTIVITY_MIN_GAP_MS = 500;

export type BuildRouteDeps = {
  builds: BuildStore;
  reviews: ReviewService;
  index: SessionIndex;
  state: Pick<AtriumState, 'settings'>;
  runner?: RunnerHub;
};

function idParam(raw: string, what: string): string {
  if (!SESSION_ID_RE.test(raw)) throw new HttpError(400, 'bad_id', `${what} id is not valid.`);
  return raw;
}

const STORE_STATUS = { not_found: 404, in_another_build: 409, bad_id: 400 } as const;

/** Run a build or review call, turning its refusals into HTTP errors. */
async function call<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ReviewError) throw new HttpError(err.status as 400, err.code, err.message);
    if (err instanceof BuildStoreError) throw new HttpError(STORE_STATUS[err.code], err.code, err.message);
    if (err instanceof GitError) throw new HttpError(400, err.code, err.message);
    throw err;
  }
}

export function registerBuildRoutes(app: Hono, deps: BuildRouteDeps): void {
  const { builds, reviews, index } = deps;
  const present = (id: string): boolean => index.get(id) !== null;
  /** Reviews whose findings are on their way to a session: a second send waits its turn by being refused. */
  const sending = new Set<string>();

  const view = (id: string): BuildView => {
    const found = builds.view(id, present);
    if (found === null) throw new HttpError(404, 'not_found', 'Build not found.');
    return found;
  };
  const session = (id: string): SessionEntry => {
    const entry = index.get(idParam(id, 'Session'));
    if (entry === null) throw new HttpError(404, 'not_found', 'Session not found.');
    return entry;
  };
  const switchedOn = (): void => {
    if (!deps.state.settings.builds) throw new HttpError(409, 'builds_off', BUILDS_OFF);
  };

  app.get('/api/builds', (c) => {
    const closed = c.req.query('closed') === '1';
    return ok(c, builds.list().filter((b) => closed || b.closedAt === null).map((b) => view(b.id)));
  });

  app.post('/api/builds', async (c) => {
    switchedOn();
    const body = await parseBody(c, CreateBuildBodySchema);
    const entry = session(body.sessionId);
    const baseRef = await defaultBaseRef(entry.cwd, entry.branch);
    const made = await call(() => builds.create({ title: body.title ?? entry.title, cwd: entry.cwd, baseRef, sessionId: entry.id }));
    return ok(c, view(made.id), 201);
  });

  app.get('/api/reviewers', async (c) => ok(c, await reviews.statuses()));

  app.get('/api/builds/:id', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    view(id);
    await reviews.refreshOutdated(id);
    return ok(c, view(id));
  });

  app.patch('/api/builds/:id', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    const body = await parseBody(c, PatchBuildBodySchema);
    if (Object.keys(body).length === 0) throw new HttpError(400, 'bad_request', 'Nothing to change.');
    const build = view(id);
    const baseRef = body.baseRef === undefined ? undefined : await call(() => resolveRef(build.cwd, body.baseRef as string));
    await call(() => builds.patch(id, { ...body, ...(baseRef !== undefined && { baseRef }) }));
    return ok(c, view(id));
  });

  app.delete('/api/builds/:id', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    view(id);
    if (builds.running(id) !== null) throw new HttpError(409, 'review_running', 'A review of this build is running. Cancel it first.');
    await call(() => builds.remove(id));
    return ok(c, {});
  });

  app.post('/api/builds/:id/sessions', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    const body = await parseBody(c, BuildSessionBodySchema);
    view(id);
    if (body.member) session(body.sessionId);
    await call(() => builds.setMember(id, idParam(body.sessionId, 'Session'), body.member));
    return ok(c, view(id));
  });

  app.get('/api/builds/:id/review-preview', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    return ok(c, await call(() => reviews.preview(id)));
  });

  app.post('/api/builds/:id/reviews', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    const body = await parseBody(c, StartReviewBodySchema);
    return ok(c, await call(() => reviews.start(id, body)), 202);
  });

  app.post('/api/builds/:id/reviews/:rid/cancel', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    return ok(c, await call(() => reviews.cancel(id, idParam(c.req.param('rid'), 'Review'))));
  });

  app.patch('/api/builds/:id/reviews/:rid/findings/:fid', async (c) => {
    const id = idParam(c.req.param('id'), 'Build');
    const rid = idParam(c.req.param('rid'), 'Review');
    const fid = c.req.param('fid');
    const body = await parseBody(c, PatchFindingBodySchema);
    const finding = builds.review(id, rid)?.findings.find((f) => f.id === fid);
    if (finding === undefined) throw new HttpError(404, 'not_found', 'Finding not found.');
    // Only the owner's own triage is undone here: what was sent or fixed stays as it is.
    if (finding.state !== 'open' && finding.state !== 'dismissed') {
      throw new HttpError(409, 'bad_finding', 'This finding was already sent or fixed.');
    }
    return ok(c, await call(() => builds.patchFindings(id, rid, [fid], { state: body.state })));
  });

  app.post('/api/builds/:id/reviews/:rid/send', async (c) => {
    switchedOn();
    const id = idParam(c.req.param('id'), 'Build');
    const rid = idParam(c.req.param('rid'), 'Review');
    const body = await parseBody(c, SendFindingsBodySchema);
    const build = view(id);
    const review = builds.review(id, rid);
    if (review === null) throw new HttpError(404, 'not_found', 'Review not found.');
    if (!build.sessionIds.includes(body.sessionId)) throw new HttpError(400, 'not_a_member', 'That session is not in this build.');
    const wanted = new Set(body.findingIds);
    const chosen = review.findings.filter((f) => wanted.has(f.id) && f.state === 'open');
    if (chosen.length !== wanted.size) throw new HttpError(400, 'bad_finding', 'Some of those findings are not open in this review.');
    const runner = deps.runner;
    if (runner === undefined) throw new HttpError(503, 'no_runner', 'Running sessions is not available.');
    const target = session(body.sessionId);
    if (sending.has(rid)) throw new HttpError(409, 'sending', 'These findings are already being sent.');
    sending.add(rid);
    try {
      if (!runner.has(target.id)) await hubCall(() => runner.continue(target.id));
      await hubCall(() => runner.send(target.id, findingsMessage(review.reviewer, review.model, chosen)));
      // Marked only now: findings whose message did not go stay open.
      const sent = await call(() => builds.patchFindings(id, rid, chosen.map((f) => f.id), {
        state: 'sent', sentTo: target.id, sentAt: Date.now(),
      }));
      return ok(c, sent);
    } finally {
      sending.delete(rid);
    }
  });
}

/** Push build changes to every socket, and a review's activity at most twice a second. */
export function connectBuilds(builds: BuildStore, sockets: Pick<Sockets, 'broadcast'>, index: SessionIndex) {
  const lastActivity = new Map<string, number>();
  const changed = (change: BuildChange): void => {
    const build = change.kind === 'removed' ? null : builds.view(change.buildId, (id) => index.get(id) !== null);
    const event: ServerEvent = build === null
      ? { type: 'build.removed', buildId: change.buildId, sessionIds: change.sessionIds }
      : { type: 'build.changed', build };
    sockets.broadcast(event);
  };
  builds.on('changed', changed);
  return {
    activity(e: ReviewActivity): void {
      const now = Date.now();
      if (now - (lastActivity.get(e.reviewId) ?? 0) < ACTIVITY_MIN_GAP_MS) return;
      lastActivity.set(e.reviewId, now);
      sockets.broadcast({ type: 'review.activity', ...e });
    },
    disconnect: (): void => void builds.off('changed', changed),
  };
}

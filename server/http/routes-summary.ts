import type { Hono } from 'hono';
import { SESSION_ID_RE } from '../../shared/text';
import type { Summarizer } from '../brief/summarizer';
import type { SessionIndex } from '../index/session-index';
import { HttpError, ok } from './envelope';

export type SummaryRouteDeps = { summarizer: Pick<Summarizer, 'request'>; index: Pick<SessionIndex, 'get'> };

/** POST /api/sessions/:id/summary -> 202; the result arrives as summary.ready / summary.failed. */
export function registerSummaryRoutes(app: Hono, deps: SummaryRouteDeps): void {
  app.post('/api/sessions/:id/summary', (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID_RE.test(id)) throw new HttpError(400, 'bad_id', 'Session id is not valid.');
    if (deps.index.get(id) === null) throw new HttpError(404, 'not_found', 'Session not found.');
    void deps.summarizer.request(id, { explicit: true });
    return ok(c, { started: true }, 202);
  });
}

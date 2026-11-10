import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { registerSummaryRoutes } from '../../../server/http/routes-summary';
import { HttpError, fail } from '../../../server/http/envelope';

const ID = '11111111-1111-4111-8111-111111111111';

function appWith(known: boolean) {
  const request = vi.fn(() => Promise.resolve());
  const app = new Hono();
  app.onError((e, c) => (e instanceof HttpError ? fail(c, e.status, e.code, e.message) : fail(c, 500, 'internal', 'x')));
  registerSummaryRoutes(app, { summarizer: { request }, index: { get: () => (known ? ({} as never) : null) } });
  return { app, request };
}

describe('POST /api/sessions/:id/summary', () => {
  it('answers 202 and requests explicitly', async () => {
    const { app, request } = appWith(true);
    const res = await app.request(`/api/sessions/${ID}/summary`, { method: 'POST' });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, data: { started: true } });
    expect(request).toHaveBeenCalledWith(ID, { explicit: true });
  });
  it('404s for an unknown session and 400s for a bad id', async () => {
    const { app, request } = appWith(false);
    expect((await app.request(`/api/sessions/${ID}/summary`, { method: 'POST' })).status).toBe(404);
    expect((await app.request('/api/sessions/nope/summary', { method: 'POST' })).status).toBe(400);
    expect(request).not.toHaveBeenCalled();
  });
});

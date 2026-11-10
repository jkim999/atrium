import { afterEach, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from './helpers';

let s: TestServer;
afterEach(async () => {
  await s?.stop();
});
const root = new URL('./fixtures-web', import.meta.url).pathname;

describe('static files', () => {
  it('serves index.html at / and unknown routes without a token', async () => {
    s = await startTestServer({ webRoot: root });
    for (const p of ['/', '/session/abc', '/canvas']) {
      const r = await s.raw(p);
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toMatch(/text\/html/);
      expect(r.text).toContain('id=root');
    }
  });

  it('serves assets with their type, and 404s a missing asset instead of falling back', async () => {
    s = await startTestServer({ webRoot: root });
    const js = await s.raw('/assets/app.js');
    expect(js.status).toBe(200);
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect((await s.raw('/assets/missing.js')).status).toBe(404);
  });

  it('does not escape the web root', async () => {
    s = await startTestServer({ webRoot: root });
    for (const p of ['/..%2f..%2fapi.test.ts', '/%2e%2e/api.test.ts', '/assets/..%2f..%2fapi.test.ts']) {
      const r = await s.raw(p);
      expect(r.text).not.toContain('describe(');
    }
  });

  it('says how to build when dist/web is missing, while the API still works', async () => {
    s = await startTestServer({ webRoot: '/nonexistent/atrium-web' });
    const r = await s.raw('/');
    expect(r.status).toBe(404);
    expect(r.text).toMatch(/npm run build/);
    expect((await s.api('/api/sessions')).status).toBe(200);
  });

  it('keeps /api and /ws out of the SPA fallback', async () => {
    s = await startTestServer({ webRoot: root });
    expect((await s.raw('/ws')).headers['content-type']).not.toMatch(/html/);
    expect((await s.raw('/api/zzz')).status).toBe(401);
  });
});

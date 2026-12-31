import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDevMode } from '../../../server/http/auth';
import { proofOf } from '../../../server/http/proof';
import { cspFor } from '../../../server/http/security';
import { startTestServer, type TestServer } from './helpers';

let s: TestServer;
afterEach(async () => {
  await s?.stop();
});

describe('proof of the token', () => {
  it('answers a nonce with its HMAC under the token, without being given the token', async () => {
    s = await startTestServer();
    const nonce = '0123456789abcdef0123456789abcdef';
    const r = await s.raw(`/atrium/proof?nonce=${nonce}`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ app: 'atrium', proof: proofOf(s.token, nonce) });
    expect(r.text).not.toContain(s.token);
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('refuses a malformed nonce and a foreign Host or Origin', async () => {
    s = await startTestServer();
    expect((await s.raw('/atrium/proof')).status).toBe(400);
    expect((await s.raw('/atrium/proof?nonce=xyz')).status).toBe(400);
    const nonce = 'f'.repeat(32);
    expect((await s.raw(`/atrium/proof?nonce=${nonce}`, { host: 'evil.example' })).status).toBe(403);
    expect((await s.raw(`/atrium/proof?nonce=${nonce}`, { origin: 'http://evil.example' })).status).toBe(403);
  });
});

describe('auth and origin checks', () => {
  it('rejects a request without a token', async () => {
    s = await startTestServer();
    const r = await s.raw('/api/sessions');
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ ok: false, error: { code: 'unauthorized', message: expect.any(String) } });
  });

  it('rejects a wrong token and a token in the query string', async () => {
    s = await startTestServer();
    expect((await s.raw('/api/sessions', { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await s.raw(`/api/sessions?t=${s.token}&token=${s.token}`)).status).toBe(401);
  });

  it('rejects a foreign Host, even with a valid token', async () => {
    s = await startTestServer();
    for (const host of ['evil.example', `127.0.0.1.evil.example:${s.port}`, `127.0.0.1:${s.port + 1}`]) {
      const r = await s.api('/api/sessions', { headers: { host } });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('bad_host');
    }
  });

  it('rejects a foreign Origin, even with a valid token', async () => {
    s = await startTestServer();
    const r = await s.api('/api/sessions', { headers: { origin: 'http://evil.example' } });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('bad_origin');
  });

  it('accepts a same-server Origin', async () => {
    s = await startTestServer();
    const r = await s.api('/api/sessions', { headers: { origin: `http://localhost:${s.port}` } });
    expect(r.status).toBe(200);
  });

  it('applies the Host check to static files and the SPA fallback too', async () => {
    s = await startTestServer();
    expect((await s.raw('/', { host: 'evil.example' })).status).toBe(403);
    expect((await s.raw('/session/abc', { host: 'evil.example' })).status).toBe(403);
  });

  it('accepts the Vite dev host and origin outside production only', async () => {
    s = await startTestServer({ dev: true });
    const dev = await s.api('/api/sessions', {
      headers: { host: '127.0.0.1:5173', origin: 'http://localhost:5173' },
    });
    expect(dev.status).toBe(200);
    await s.stop();

    s = await startTestServer({ dev: false });
    const prod = await s.api('/api/sessions', { headers: { host: '127.0.0.1:5173' } });
    expect(prod.status).toBe(403);
    const prodOrigin = await s.api('/api/sessions', { headers: { origin: 'http://localhost:5173' } });
    expect(prodOrigin.status).toBe(403);
  });

  it('keeps the dev allowance off unless ATRIUM_DEV=1 (npm start sets no NODE_ENV)', async () => {
    expect(isDevMode({})).toBe(false);
    expect(isDevMode({ NODE_ENV: 'development' })).toBe(false);
    expect(isDevMode({ ATRIUM_DEV: '1' })).toBe(true);
    vi.stubEnv('NODE_ENV', '');
    s = await startTestServer();
    expect((await s.api('/api/sessions', { headers: { origin: 'http://localhost:5173' } })).status).toBe(403);
    expect((await s.api('/api/sessions', { headers: { host: 'localhost:5173' } })).status).toBe(403);
    await expect(s.connect({ origin: 'http://localhost:5173' })).rejects.toThrow(/403/);
  });
});

describe('headers and errors', () => {
  it('sets security headers on API responses, including errors', async () => {
    s = await startTestServer();
    for (const r of [await s.api('/api/sessions'), await s.raw('/api/sessions'), await s.api('/api/nope')]) {
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(r.headers['cache-control']).toBe('no-store');
    }
  });

  it('puts the CSP on HTML only', async () => {
    s = await startTestServer({ webRoot: s0Root() });
    const html = await s.raw('/some/route');
    expect(html.status).toBe(200);
    expect(html.headers['content-security-policy']).toBe(cspFor(s.port));
    expect(html.headers['content-security-policy']).toContain(`connect-src 'self' ws://127.0.0.1:${s.port} ws://localhost:${s.port};`);
    expect(html.headers['content-security-policy']).not.toContain(':*');
    expect(html.headers['content-security-policy']).toContain("form-action 'none'; object-src 'none'");
    expect(html.headers['x-content-type-options']).toBe('nosniff');
    expect(html.headers['cache-control']).not.toBe('no-store');
    const json = await s.api('/api/sessions');
    expect(json.headers['content-security-policy']).toBeUndefined();
  });

  it('answers unknown API routes with a 404 envelope', async () => {
    s = await startTestServer();
    const r = await s.api('/api/nope');
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ ok: false, error: { code: 'not_found', message: expect.any(String) } });
  });

  it('maps bad JSON and schema errors to 400 with the first issue', async () => {
    s = await startTestServer();
    const notJson = await s.raw(
      `/api/sessions/${s.ids.plain}/seen`,
      { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' },
      'POST',
    );
    expect(notJson.status).toBe(400);
    expect(notJson.body.error.code).toBe('bad_json');
    const bad = await s.api(`/api/sessions/${s.ids.plain}/seen`, { body: { stationUuid: 5 } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('bad_request');
    expect(bad.body.error.message).toMatch(/^stationUuid: /);
  });

  it('hides internals on unexpected errors and logs them', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    s = await startTestServer({
      rename: async () => {
        throw new Error('/secret/path boom');
      },
    });
    vi.spyOn(s.index, 'recentDirs').mockImplementation(() => {
      throw new Error('/secret/path boom');
    });
    const r = await s.api('/api/dirs/recent');
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ ok: false, error: { code: 'internal', message: 'Internal server error.' } });
    expect(r.text).not.toMatch(/secret|boom|at /);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('refuses an oversized body', async () => {
    s = await startTestServer();
    const r = await s.api(`/api/sessions/${s.ids.plain}/seen`, { body: { stationUuid: 'x'.repeat(1100 * 1024) } });
    expect(r.status).toBe(413);
  });
});

function s0Root(): string {
  return new URL('./fixtures-web', import.meta.url).pathname;
}

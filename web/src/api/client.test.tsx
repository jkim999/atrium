import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, TOKEN_KEY, api, bootstrapToken, getToken, setApiForTests } from './client';

function respond(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('token bootstrap', () => {
  beforeEach(() => {
    sessionStorage.clear();
    history.replaceState(null, '', '/');
  });

  it('strips ?t= from the address bar and stores it', () => {
    history.replaceState(null, '', '/s/abc?t=secret-token&keep=1#frag');
    expect(bootstrapToken()).toBe('secret-token');
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe('secret-token');
    expect(location.pathname).toBe('/s/abc');
    expect(location.search).toBe('?keep=1');
    expect(location.hash).toBe('#frag');
    expect(getToken()).toBe('secret-token');
  });

  it('keeps a stored token when the URL has none', () => {
    sessionStorage.setItem(TOKEN_KEY, 'earlier');
    expect(bootstrapToken()).toBe('earlier');
  });

  it('returns null with no token anywhere', () => {
    expect(bootstrapToken()).toBeNull();
    expect(getToken()).toBeNull();
  });
});

describe('api', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    sessionStorage.setItem(TOKEN_KEY, 'tok');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('attaches the bearer token and unwraps the envelope', async () => {
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: [1, 2] }));
    await expect(api.get<number[]>('/sessions')).resolves.toEqual([1, 2]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/sessions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tok');
    expect(init?.method).toBe('GET');
  });

  it('accepts a path that already starts with /api', async () => {
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: null }));
    await api.get('/api/dirs/recent');
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/dirs/recent');
  });

  it('sends a JSON body on post, put and patch', async () => {
    fetchMock.mockImplementation(async () => respond(200, { ok: true, data: { id: 'x' } }));
    await api.post('/sessions', { cwd: '/w' });
    await api.put('/sessions/1/visuals/v', { baseRevision: 2 });
    await api.patch('/sessions/1', { pinned: true });
    await api.post('/sessions/1/interrupt');
    const calls = fetchMock.mock.calls.map(([, init]) => [init?.method, init?.body]);
    expect(calls).toEqual([
      ['POST', '{"cwd":"/w"}'],
      ['PUT', '{"baseRevision":2}'],
      ['PATCH', '{"pinned":true}'],
      ['POST', undefined],
    ]);
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get('content-type')).toBe('application/json');
  });

  it('throws ApiError with the envelope code', async () => {
    fetchMock.mockResolvedValue(
      respond(409, { ok: false, error: { code: 'stale_revision', message: 'Visual changed.' }, data: { revision: 4 } }),
    );
    const err = await api.get('/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'stale_revision', message: 'Visual changed.', status: 409, data: { revision: 4 } });
  });

  it('reports an unreachable server as code "network"', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'network', status: 0 });
  });

  it('reports a non-envelope reply as code "bad_response"', async () => {
    fetchMock.mockResolvedValue(respond(502, '<html>Bad gateway</html>'));
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'bad_response', status: 502 });
  });

  it('can be stubbed and restored', async () => {
    const restore = setApiForTests({ get: async () => 'stubbed' as never });
    await expect(api.get('/anything')).resolves.toBe('stubbed');
    restore();
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: 'real' }));
    await expect(api.get('/anything')).resolves.toBe('real');
  });
});

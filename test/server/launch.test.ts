import { describe, expect, it, vi } from 'vitest';
import { proofOf } from '../../server/http/proof';
import { alreadyRunning, openCommand, openInBrowser, shouldOpen } from '../../server/launch';

describe('openCommand', () => {
  it('names the opener of each platform, with the address as one argument', () => {
    const url = 'http://127.0.0.1:4317/?t=abc';
    expect(openCommand('darwin', url)).toEqual({ file: 'open', args: [url] });
    expect(openCommand('linux', url)).toEqual({ file: 'xdg-open', args: [url] });
    expect(openCommand('win32', url)).toEqual({ file: 'cmd', args: ['/c', 'start', '', url] });
    expect(openCommand('aix', url)).toBeNull();
  });
});

describe('openInBrowser', () => {
  it('does nothing on a platform with no opener to name', () => {
    expect(() => openInBrowser('http://127.0.0.1:4317/', 'aix')).not.toThrow();
  });
});

describe('shouldOpen', () => {
  const tty = { isTTY: true };
  it('opens the browser when started by hand in a terminal, the demo included', () => {
    expect(shouldOpen({}, tty)).toBe(true);
    expect(shouldOpen({ ATRIUM_DRIVER: 'fake' }, tty)).toBe(true);
  });

  it('does not when told not to, in dev (Vite serves the page), in CI, or without a terminal', () => {
    expect(shouldOpen({ ATRIUM_OPEN: '0' }, tty)).toBe(false);
    expect(shouldOpen({ ATRIUM_DEV: '1' }, tty)).toBe(false);
    expect(shouldOpen({}, { isTTY: false })).toBe(false);
    expect(shouldOpen({ CI: 'true' }, tty)).toBe(false);
  });

  it('ATRIUM_OPEN=1 opens it whatever else is set', () => {
    expect(shouldOpen({ ATRIUM_OPEN: '1', CI: 'true' }, { isTTY: false })).toBe(true);
  });
});

describe('alreadyRunning', () => {
  const TOKEN = 'a'.repeat(64);
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
  /** A server that holds `token`: it answers the nonce it is asked with. */
  const holding = (token: string) => vi.fn(async (url: string | URL | Request) => {
    const nonce = new URL(String(url)).searchParams.get('nonce') ?? '';
    return json({ app: 'atrium', proof: proofOf(token, nonce) });
  });

  it('is true when the port proves it holds this home\'s token, and the token is never sent', async () => {
    const fetcher = holding(TOKEN);
    expect(await alreadyRunning(4317, TOKEN, fetcher as typeof fetch)).toBe(true);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:4317\/atrium\/proof\?nonce=[0-9a-f]{32}$/);
    expect(JSON.stringify(init)).not.toContain(TOKEN);
    expect(url).not.toContain(TOKEN);
    expect(init).toMatchObject({ redirect: 'manual' });
    expect((init as { headers?: unknown }).headers).toBeUndefined();
  });

  it('is false for an Atrium on another home, for anything that merely answers 200, and for silence', async () => {
    expect(await alreadyRunning(4317, TOKEN, holding('b'.repeat(64)) as typeof fetch)).toBe(false);
    expect(await alreadyRunning(4317, TOKEN, (async () => json({})) as typeof fetch)).toBe(false);
    expect(await alreadyRunning(4317, TOKEN, (async () => new Response('<html>', { status: 200 })) as typeof fetch)).toBe(false);
    expect(await alreadyRunning(4317, TOKEN, (async () => json({ app: 'atrium', proof: 'zz' })) as typeof fetch)).toBe(false);
    expect(await alreadyRunning(4317, TOKEN, (async () => json({}, 404)) as typeof fetch)).toBe(false);
    expect(await alreadyRunning(4317, TOKEN, (async () => { throw new Error('refused'); }) as typeof fetch)).toBe(false);
  });
});

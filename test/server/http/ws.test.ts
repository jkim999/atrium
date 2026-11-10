import { afterEach, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { closeCode, collect, startTestServer, until, type TestServer } from './helpers';

let s: TestServer;
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const w of sockets.splice(0)) w.terminate();
  await s?.stop();
});

async function open(headers?: Record<string, string>): Promise<WebSocket> {
  const ws = await s.connect(headers);
  sockets.push(ws);
  return ws;
}
const send = (ws: WebSocket, m: unknown): void => ws.send(typeof m === 'string' ? m : JSON.stringify(m));
async function authed(): Promise<WebSocket> {
  const ws = await open();
  send(ws, { type: 'auth', token: s.token });
  await until(() => s.sockets.authedCount > 0);
  return ws;
}

describe('websocket upgrade checks', () => {
  it('refuses a foreign Origin and a foreign Host before upgrading', async () => {
    s = await startTestServer();
    await expect(s.connect({ origin: 'http://evil.example' })).rejects.toThrow(/403/);
    await expect(s.connect({ host: 'evil.example' })).rejects.toThrow(/403/);
    expect(s.sockets.authedCount).toBe(0);
  });

  it('accepts the dev origin only in dev mode', async () => {
    s = await startTestServer({ dev: true });
    sockets.push(await s.connect({ origin: 'http://localhost:5173' }));
    await s.stop();
    s = await startTestServer({ dev: false });
    await expect(s.connect({ origin: 'http://localhost:5173' })).rejects.toThrow(/403/);
  });

  it('serves only /ws', async () => {
    s = await startTestServer();
    const { default: WS } = await import('ws');
    const ws = new WS(`ws://127.0.0.1:${s.port}/other`);
    await expect(new Promise((_, rej) => ws.once('error', rej))).rejects.toThrow(/404/);
  });
});

describe('websocket handshake', () => {
  it('closes 4401 when the first message is not a valid auth', async () => {
    s = await startTestServer();
    const a = await open();
    const codeA = closeCode(a);
    send(a, { type: 'subscribe', sessionId: s.ids.plain });
    expect(await codeA).toBe(4401);

    const b = await open();
    const codeB = closeCode(b);
    send(b, { type: 'auth', token: 'wrong' });
    expect(await codeB).toBe(4401);
  });

  it('closes 4401 when no auth arrives in time', async () => {
    s = await startTestServer();
    const ws = await open();
    expect(await closeCode(ws)).toBe(4401);
  }, 8000);

  it('closes 4400 on an invalid message, a binary frame, or a bad session id', async () => {
    s = await startTestServer();
    for (const bad of ['not json', { type: 'nope' }, { type: 'subscribe' }, { type: 'subscribe', sessionId: '../x' }]) {
      const ws = await authed();
      const code = closeCode(ws);
      send(ws, bad);
      expect(await code).toBe(4400);
      await until(() => s.sockets.authedCount === 0);
    }
    const ws = await authed();
    const code = closeCode(ws);
    ws.send(Buffer.from([1, 2, 3]));
    expect(await code).toBe(4400);
  });

  it('caps subscriptions at 20 per socket', async () => {
    s = await startTestServer();
    const ws = await authed();
    const code = closeCode(ws);
    for (let i = 0; i < 21; i++) {
      send(ws, { type: 'subscribe', sessionId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` });
    }
    expect(await code).toBe(4429);
  });
});

describe('socket caps', () => {
  it('refuses sockets beyond the unauthenticated cap with 1013', async () => {
    s = await startTestServer();
    const idle = await Promise.all(Array.from({ length: 8 }, () => s.connect()));
    const extra = await s.connect();
    expect(await closeCode(extra)).toBe(1013);
    for (const w of idle) w.close();
  });
});

describe('websocket events', () => {
  it('pushes sessions.changed with the new counts after POST seen', async () => {
    s = await startTestServer();
    const ws = await authed();
    const got = collect(ws);
    send(ws, { type: 'subscribe', sessionId: s.ids.plain });
    await until(() => s.sockets.subscriberCount(s.ids.plain) === 1);

    const detail = await s.api(`/api/sessions/${s.ids.plain}`);
    got.length = 0;
    const last = detail.body.data.brief.stations.at(-1).uuid;
    expect((await s.api(`/api/sessions/${s.ids.plain}/seen`, { body: { stationUuid: last } })).status).toBe(200);

    const ev = await until(() =>
      got.find((m) => m.type === 'sessions.changed' && m.entries.some((e: { id: string; unseenStations: number }) => e.id === s.ids.plain && e.unseenStations === 0)),
    );
    expect(ev.removed).toEqual([]);
  });

  it('sends brief.changed to subscribers only, and stops after unsubscribe', async () => {
    s = await startTestServer();
    const sub = await authed();
    const other = await open();
    send(other, { type: 'auth', token: s.token });
    await until(() => s.sockets.authedCount === 2);
    const subGot = collect(sub);
    const otherGot = collect(other);
    send(sub, { type: 'subscribe', sessionId: s.ids.plain });
    await until(() => s.sockets.subscriberCount(s.ids.plain) === 1);

    await s.index.refresh(s.ids.plain); // a recompute of a watched id emits 'brief'
    await until(() => subGot.some((m) => m.type === 'brief.changed' && m.sessionId === s.ids.plain));
    expect(otherGot.some((m) => m.type === 'brief.changed')).toBe(false);

    send(sub, { type: 'unsubscribe', sessionId: s.ids.plain });
    await until(() => s.sockets.subscriberCount(s.ids.plain) === 0);
    subGot.length = 0;
    await s.index.refresh(s.ids.plain);
    await new Promise((r) => setTimeout(r, 150));
    expect(subGot.some((m) => m.type === 'brief.changed')).toBe(false);
  });

  it('does not send to sockets that have not authenticated', async () => {
    s = await startTestServer();
    const ws = await open();
    const got = collect(ws);
    s.sockets.broadcast({ type: 'sessions.changed', entries: [], removed: ['x'] });
    await new Promise((r) => setTimeout(r, 100));
    expect(got).toEqual([]);
  });

  it('drops a socket whose send buffer is over the limit', async () => {
    s = await startTestServer();
    const ws = await authed();
    const closed = closeCode(ws);
    // Pause reading so the server-side buffer fills.
    ws.pause();
    (ws as unknown as { _socket: { pause(): void } })._socket.pause();
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 400 && s.sockets.authedCount > 0; i++) {
      s.sockets.broadcast({ type: 'summary.failed', sessionId: 'a', message: chunk });
      await new Promise((r) => setImmediate(r));
    }
    expect(s.sockets.authedCount).toBe(0);
    ws.terminate();
    await closed;
  }, 20000);

  it('lets the server close with sockets still open', async () => {
    s = await startTestServer();
    await authed();
    await s.close();
    expect(s.server.listening).toBe(false);
  });
});

import type { ServerEvent } from '@shared/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOKEN_KEY } from './client';
import { FakeWebSocket } from './fake-socket';
import { connectSocket } from './socket';

const WebSocketCtor = FakeWebSocket as unknown as typeof WebSocket;
const changed: ServerEvent = { type: 'sessions.changed', entries: [], removed: ['gone'] };

describe('connectSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.reset();
    sessionStorage.setItem(TOKEN_KEY, 'tok');
  });
  afterEach(() => vi.useRealTimers());

  it('authenticates first, then subscribes', () => {
    const socket = connectSocket(() => {}, { WebSocketCtor });
    expect(socket.status()).toBe('connecting');
    socket.subscribe('a');
    const ws = FakeWebSocket.latest();
    expect(ws.sent).toEqual([]);
    ws.open();
    expect(socket.status()).toBe('open');
    expect(ws.sent).toEqual([
      { type: 'auth', token: 'tok' },
      { type: 'subscribe', sessionId: 'a' },
    ]);
    socket.subscribe('b');
    socket.unsubscribe('a');
    expect(ws.sent.slice(2)).toEqual([
      { type: 'subscribe', sessionId: 'b' },
      { type: 'unsubscribe', sessionId: 'a' },
    ]);
    socket.close();
  });

  it('delivers valid events and drops malformed ones', () => {
    const onEvent = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const socket = connectSocket(onEvent, { WebSocketCtor });
    const ws = FakeWebSocket.latest();
    ws.open();
    ws.message(changed);
    ws.message('not json');
    ws.message({ type: 'nonsense' });
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(changed);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
    socket.close();
  });

  it('reconnects with backoff, resubscribes and calls onReconnect', () => {
    const onReconnect = vi.fn();
    const statuses: string[] = [];
    const socket = connectSocket(() => {}, { WebSocketCtor });
    socket.onReconnect(onReconnect);
    socket.onStatus((s) => statuses.push(s));
    socket.subscribe('a');
    FakeWebSocket.latest().open();
    expect(onReconnect).not.toHaveBeenCalled();

    FakeWebSocket.latest().drop();
    expect(socket.status()).toBe('down');
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(499);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(2);

    const second = FakeWebSocket.latest();
    second.open();
    expect(second.sent).toEqual([
      { type: 'auth', token: 'tok' },
      { type: 'subscribe', sessionId: 'a' },
    ]);
    expect(onReconnect).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(['open', 'down', 'open']);
    socket.close();
  });

  it('backs off 0.5, 1, 2, 4, 8, 8 seconds and resets after a good connection', () => {
    const socket = connectSocket(() => {}, { WebSocketCtor });
    const delays = [500, 1000, 2000, 4000, 8000, 8000];
    delays.forEach((delay, i) => {
      FakeWebSocket.latest().drop();
      vi.advanceTimersByTime(delay - 1);
      expect(FakeWebSocket.instances).toHaveLength(i + 1);
      vi.advanceTimersByTime(1);
      expect(FakeWebSocket.instances).toHaveLength(i + 2);
    });
    FakeWebSocket.latest().open();
    FakeWebSocket.latest().drop();
    vi.advanceTimersByTime(500);
    expect(FakeWebSocket.instances).toHaveLength(delays.length + 2);
    socket.close();
  });

  it('retry() reconnects at once, and close() stops for good', () => {
    const socket = connectSocket(() => {}, { WebSocketCtor });
    FakeWebSocket.latest().drop();
    socket.retry();
    expect(FakeWebSocket.instances).toHaveLength(2);
    socket.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(socket.status()).toBe('down');
  });
});

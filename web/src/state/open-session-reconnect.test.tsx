import type { SessionDetail, TimelineItem } from '@shared/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApiForTests } from '../api/client';
import { type SocketHandle, setSocketFactoryForTests } from '../api/socket';
import { makeDetail, makeRequest, textItem, toolItem, userItem } from '../session/fixtures';
import { mergeRefetched } from '../session/model';
import { startLive } from './live';
import { resetOpenSessionForTests, useOpenSession } from './open-session';

const store = () => useOpenSession.getState();
const notice = (id: string, stationUuid: string, text: string, level: 'info' | 'error' = 'info'): TimelineItem =>
  ({ type: 'notice', id, stationUuid, at: 13_000, level, text });

describe('open session across a reconnect', () => {
  let detail: SessionDetail;
  let timeline: TimelineItem[];
  let restore = () => {};
  let stop = () => {};
  let reconnect: () => Promise<void>;
  const post = vi.fn();

  beforeEach(() => {
    resetOpenSessionForTests();
    detail = makeDetail();
    timeline = [userItem('st-1', 'Second prompt'), textItem('m1:t0', 'st-1', 'On it.')];
    post.mockReset().mockResolvedValue({ uuid: 'sent-1' });
    restore = setApiForTests({
      get: (async (path: string) => (path.includes('/timeline') ? timeline : path.endsWith('/sessions') ? [] : detail)) as never,
      post: post as never,
    });
    let listeners: Array<() => void> = [];
    const handle: SocketHandle = {
      subscribe: () => {}, unsubscribe: () => {}, status: () => 'open', retry: () => {}, close: () => {},
      onStatus: () => () => {},
      onReconnect: (listener) => {
        listeners = [...listeners, listener];
        return () => {};
      },
    };
    setSocketFactoryForTests(() => handle);
    stop = startLive();
    reconnect = async () => {
      const before = store().detail;
      for (const listener of listeners) listener();
      // The refetch has been adopted once the detail object is replaced.
      await vi.waitFor(() => expect(store().detail).not.toBe(before));
    };
  });
  afterEach(() => {
    store().close();
    stop();
    setSocketFactoryForTests(null);
    restore();
  });

  const id = () => detail.entry.id;
  /** What the server holds when the socket comes back. */
  const drop = (next: Partial<SessionDetail>) => {
    detail = { ...detail, ...next };
  };

  it('settles cards whose requests the server dropped while the socket was away', async () => {
    detail = { ...detail, pendingPermissions: [makeRequest(id()), makeRequest(id(), { id: 'req-2' })] };
    await store().open(id());
    store().apply({ type: 'permission.requested', request: makeRequest(id(), { id: 'req-3' }) });
    await store().decide('req-3', { decision: 'allow' });
    drop({ pendingPermissions: [makeRequest(id(), { id: 'req-2' })] });
    await reconnect();
    expect(store().resolutions).toEqual({ 'req-1': 'cancelled', 'req-3': 'allowed' });
    expect(store().permissions.map((r) => r.id)).toEqual(['req-1', 'req-2', 'req-3']);
  });

  it('keeps one "Interrupted" under its own turn when the transcript words the hub notice', async () => {
    await store().open(id());
    store().apply({ type: 'timeline.items', sessionId: id(), items: [notice('interrupt-abc', 'st-1', 'Interrupted')] });
    await store().send('next thing');
    timeline = [...timeline, notice('marker-1:n', 'st-1', 'Interrupted'), userItem('sent-1', 'next thing'), textItem('m2:t0', 'sent-1', 'Sure.')];
    drop({});
    await reconnect();
    expect(store().items.map((i) => i.id)).toEqual(['st-1', 'm1:t0', 'marker-1:n', 'sent-1', 'm2:t0']);
  });

  it('drops a hub error notice the same way, and keeps one the transcript does not have', async () => {
    await store().open(id());
    store().apply({
      type: 'timeline.items', sessionId: id(),
      items: [notice('error-1', 'st-1', 'API error: overloaded', 'error'), notice('error-2', 'st-1', 'Claude Code stopped unexpectedly.', 'error')],
    });
    timeline = [...timeline, notice('api-1:n', 'st-1', 'API error: overloaded', 'error')];
    drop({});
    await reconnect();
    expect(store().items.map((i) => i.id)).toEqual(['st-1', 'm1:t0', 'api-1:n', 'error-2']);
  });

  it('a summary request whose answer was lost stops reading as pending', async () => {
    await store().open(id());
    await store().requestSummary();
    expect(store().summaryState).toBe('pending');
    drop({});
    await reconnect();
    expect(store().summaryState).toBe('idle');
  });
});

describe('mergeRefetched', () => {
  const ids = (items: TimelineItem[]) => items.map((i) => i.id);
  const a = userItem('a', 'one');
  const b = textItem('b', 'a', 'reply');
  const c = userItem('c', 'two');

  it('puts what was missed where the page has it, not at the end', () => {
    const missed = toolItem('t1', 'a');
    expect(ids(mergeRefetched([a, b, c], [a, missed, b, c]))).toEqual(['a', 't1', 'b', 'c']);
  });

  it('keeps older pages in front and pending or streaming items behind', () => {
    const old = userItem('old', 'zero');
    const pending = userItem('p', 'queued', { pending: true });
    const streaming = textItem('s', 'c', 'half', { streaming: true });
    expect(ids(mergeRefetched([old, a, b, pending, streaming], [a, b, c]))).toEqual(['old', 'a', 'b', 'c', 'p', 's']);
  });

  it('takes the page copy of an item both hold, and returns the held items for an empty page', () => {
    const final = textItem('b', 'a', 'reply, finished');
    expect(mergeRefetched([a, b], [a, final])[1]).toBe(final);
    expect(ids(mergeRefetched([a, b], []))).toEqual(['a', 'b']);
  });
});

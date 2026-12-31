import type { SessionDetail, TimelineItem } from '@shared/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setApiForTests } from '../api/client';
import { makeBrief, makeDetail, makeRequest, makeStation, textItem, userItem } from '../session/fixtures';
import { resetOpenSessionForTests, useOpenSession } from './open-session';

const store = () => useOpenSession.getState();

describe('open-session store', () => {
  let detail: SessionDetail;
  let timeline: TimelineItem[];
  let restore = () => {};
  const get = vi.fn();
  const post = vi.fn();
  const patch = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    resetOpenSessionForTests();
    detail = makeDetail({
      brief: {
        stations: [makeStation(0), makeStation(1, { seen: false }), makeStation(2, { seen: false })],
        delta: { fromStation: 1, stations: 2, files: ['/work/example/a.ts'], errors: 1 },
      },
    });
    timeline = [userItem('st-2', 'Third prompt'), textItem('m1:t0', 'st-2', 'Hello')];
    get.mockReset().mockImplementation(async (path: string) => (path.includes('/timeline') ? timeline : detail));
    post.mockReset().mockResolvedValue({ uuid: 'new-uuid' });
    patch.mockReset().mockResolvedValue(null);
    restore = setApiForTests({ get: get as never, post: post as never, patch: patch as never });
  });
  afterEach(() => {
    store().close();
    restore();
    vi.useRealTimers();
  });

  const id = () => detail.entry.id;

  it('opens: fetches detail and the latest page, and snapshots the delta', async () => {
    await store().open(id());
    expect(get).toHaveBeenCalledWith(`/sessions/${id()}`);
    expect(get).toHaveBeenCalledWith(`/sessions/${id()}/timeline?limit=100`);
    expect(store().status).toBe('ready');
    expect(store().items.map((i) => i.id)).toEqual(['st-2', 'm1:t0']);
    expect(store().deltaSnapshot?.stations).toBe(2);
    expect(store().hasMore).toBe(false);
  });

  it('marks seen after three seconds and keeps the snapshot when the delta clears', async () => {
    await store().open(id());
    expect(post).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/seen`, { stationUuid: 'st-2' });
    store().apply({ type: 'brief.changed', sessionId: id(), brief: makeBrief({ sessionId: id(), delta: null }) });
    expect(store().detail?.brief.delta).toBeNull();
    expect(store().deltaSnapshot?.stations).toBe(2);
  });

  it('marks seen again when the turn on screen finishes: its end is what the owner watched', async () => {
    const running = [makeStation(0), makeStation(1), makeStation(2, { outcome: 'running', endedAt: undefined })];
    detail = makeDetail({ brief: { stations: running, delta: null } });
    await store().open(id());
    await vi.advanceTimersByTimeAsync(3000);
    expect(post).toHaveBeenCalledTimes(1);
    const same = makeBrief({ sessionId: id(), stations: running, delta: null });
    store().apply({ type: 'brief.changed', sessionId: id(), brief: same });
    expect(post).toHaveBeenCalledTimes(1);
    const done = [makeStation(0), makeStation(1), makeStation(2, { outcome: 'done', endedAt: 9_000 })];
    store().apply({ type: 'brief.changed', sessionId: id(), brief: makeBrief({ sessionId: id(), stations: done, delta: null }) });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith(`/sessions/${id()}/seen`, { stationUuid: 'st-2' });
  });

  it('does not mark seen once the session is closed', async () => {
    await store().open(id());
    store().close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(post).not.toHaveBeenCalled();
  });

  it('marks unseen with a null station and stops re-marking', async () => {
    await store().open(id());
    await store().markUnseen();
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/seen`, { stationUuid: null });
    await vi.advanceTimersByTimeAsync(5000);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('appends a delta to the streaming item', async () => {
    await store().open(id());
    store().apply({ type: 'timeline.delta', sessionId: id(), itemId: 'm1:t0', text: ', world' });
    const item = store().items.find((i) => i.id === 'm1:t0');
    expect(item?.type === 'assistant_text' && item.text).toBe('Hello, world');
  });

  it('starts a streaming item when a delta arrives before its item', async () => {
    await store().open(id());
    store().apply({ type: 'timeline.delta', sessionId: id(), itemId: 'm2:t0', text: 'New' });
    const item = store().items.at(-1);
    expect(item).toMatchObject({ id: 'm2:t0', type: 'assistant_text', text: 'New', streaming: true, stationUuid: 'st-2' });
  });

  it('replaces items with the same id instead of duplicating, keeping first-appearance order', async () => {
    await store().open(id());
    store().apply({
      type: 'timeline.items', sessionId: id(),
      items: [textItem('m1:t0', 'st-2', 'Hello, final'), textItem('m1:t1', 'st-2', 'More')],
    });
    expect(store().items.map((i) => i.id)).toEqual(['st-2', 'm1:t0', 'm1:t1']);
    expect(store().items[1]).toMatchObject({ text: 'Hello, final' });
  });

  it('ignores events for other sessions', async () => {
    await store().open(id());
    store().apply({ type: 'timeline.items', sessionId: 'other', items: [textItem('x', 'st-2', 'no')] });
    expect(store().items).toHaveLength(2);
  });

  it('send adds a pending item under the returned uuid, and the server item replaces it', async () => {
    await store().open(id());
    await store().send('Do the thing');
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/messages`, { text: 'Do the thing' });
    expect(store().items.at(-1)).toMatchObject({ id: 'new-uuid', type: 'user', pending: true, text: 'Do the thing' });
    // acting in the session marks it seen without waiting for the timer
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/seen`, { stationUuid: 'st-2' });
    store().apply({ type: 'timeline.items', sessionId: id(), items: [userItem('new-uuid', 'Do the thing')] });
    const sent = store().items.filter((i) => i.id === 'new-uuid');
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('pending');
  });

  it('loadOlder asks for the page before the first held item and prepends it', async () => {
    timeline = Array.from({ length: 100 }, (_, i) => textItem(`n${i}`, 'st-2', `t${i}`));
    await store().open(id());
    expect(store().hasMore).toBe(true);
    timeline = [textItem('old-1', 'st-1', 'older'), textItem('n0', 'st-2', 'dup')];
    await store().loadOlder();
    expect(get).toHaveBeenLastCalledWith(`/sessions/${id()}/timeline?before=n0&limit=100`);
    expect(store().items.slice(0, 2).map((i) => i.id)).toEqual(['old-1', 'n0']);
    expect(store().items).toHaveLength(101);
    expect(store().hasMore).toBe(false);
  });

  it('tracks permission requests and their resolution', async () => {
    detail = { ...detail, pendingPermissions: [makeRequest(id())] };
    await store().open(id());
    expect(store().permissions).toHaveLength(1);
    store().apply({ type: 'permission.requested', request: makeRequest(id(), { id: 'req-2' }) });
    store().apply({ type: 'permission.requested', request: makeRequest('other-session', { id: 'req-3' }) });
    expect(store().permissions.map((p) => p.id)).toEqual(['req-1', 'req-2']);
    store().apply({ type: 'permission.resolved', sessionId: id(), requestId: 'req-2', outcome: 'cancelled' });
    expect(store().resolutions).toEqual({ 'req-2': 'cancelled' });
  });

  it('decide posts the decision and records it', async () => {
    detail = { ...detail, pendingPermissions: [makeRequest(id())] };
    await store().open(id());
    await store().decide('req-1', { decision: 'deny', note: 'not now' });
    expect(post).toHaveBeenCalledWith('/permissions/req-1', { decision: 'deny', note: 'not now' });
    expect(store().resolutions['req-1']).toBe('denied');
  });

  it('follows a summary request through pending to ready or failed', async () => {
    await store().open(id());
    await store().requestSummary();
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/summary`, undefined);
    expect(store().summaryState).toBe('pending');
    store().apply({ type: 'summary.failed', sessionId: id(), message: 'model unavailable' });
    expect(store().summaryState).toBe('failed');
    await store().requestSummary();
    const summary = {
      headline: 'Uploads resume', standing: 'Tests pass', next: 'Ship', decisions: [], openQuestions: [],
      stationLabels: {}, generatedAt: 1, coversThroughUuid: 'st-2', model: 'haiku',
    };
    store().apply({ type: 'summary.ready', sessionId: id(), summary });
    expect(store().summaryState).toBe('idle');
    expect(store().detail?.brief.summary?.headline).toBe('Uploads resume');
  });

  it('marks the summary failed when the request itself is refused', async () => {
    await store().open(id());
    post.mockRejectedValueOnce(new ApiError({ code: 'error', message: 'nope', status: 500 }));
    await store().requestSummary();
    expect(store().summaryState).toBe('failed');
  });

  it('rename is optimistic and restores the old title on failure', async () => {
    await store().open(id());
    const old = detail.entry.title;
    patch.mockRejectedValueOnce(new ApiError({ code: 'error', message: 'Could not rename.', status: 500 }));
    const attempt = store().rename('New name');
    expect(store().detail?.entry.title).toBe('New name');
    await expect(attempt).rejects.toThrow('Could not rename.');
    expect(store().detail?.entry.title).toBe(old);
    await store().rename('Second');
    expect(patch).toHaveBeenLastCalledWith(`/sessions/${id()}`, { title: 'Second' });
    expect(store().detail?.entry.title).toBe('Second');
  });

  it('follows the index: entry updates replace the entry, removal marks the session missing', async () => {
    await store().open(id());
    store().apply({ type: 'sessions.changed', entries: [{ ...detail.entry, attention: 'working' }], removed: [] });
    expect(store().detail?.entry.attention).toBe('working');
    store().apply({ type: 'sessions.changed', entries: [], removed: [id()] });
    expect(store().status).toBe('missing');
  });

  it('reports a missing transcript and other load failures', async () => {
    get.mockRejectedValue(new ApiError({ code: 'not_found', message: 'No such session.', status: 404 }));
    await store().open(id());
    expect(store().status).toBe('missing');
    get.mockRejectedValue(new ApiError({ code: 'network', message: "Can't reach Atrium's server.", status: 0 }));
    await store().open(id());
    expect(store().status).toBe('error');
    expect(store().loadError).toBe("Can't reach Atrium's server.");
  });

  it('continueHere adopts the returned entry and fork returns the new one', async () => {
    await store().open(id());
    post.mockResolvedValueOnce({ ...detail.entry, live: 'atrium', title: 'Continued' });
    await store().continueHere();
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/continue`, undefined);
    expect(store().detail?.entry.title).toBe('Continued');
    post.mockResolvedValueOnce({ ...detail.entry, id: 'forked' });
    const forked = await store().fork('try it another way');
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/fork`, { text: 'try it another way' });
    expect(forked.id).toBe('forked');
  });
});

describe('open-session: seen only while on screen, ids as path segments', () => {
  let restore = () => {};
  const post = vi.fn();
  const get = vi.fn();
  let visibility: DocumentVisibilityState = 'visible';
  const show = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    resetOpenSessionForTests();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    const detail = makeDetail();
    get.mockReset().mockImplementation(async (path: string) => (path.includes('/timeline') ? [] : detail));
    post.mockReset().mockResolvedValue({ uuid: 'u' });
    restore = setApiForTests({ get: get as never, post: post as never });
  });
  afterEach(() => {
    store().close();
    restore();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('a session opened in a background tab is not marked seen until it has been visible for three seconds', async () => {
    visibility = 'hidden';
    const detail = makeDetail();
    get.mockImplementation(async (path: string) => (path.includes('/timeline') ? [] : detail));
    await store().open(detail.entry.id);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(post).not.toHaveBeenCalled();
    show('visible');
    await vi.advanceTimersByTimeAsync(2000);
    show('hidden');
    await vi.advanceTimersByTimeAsync(5000);
    expect(post).not.toHaveBeenCalled();
    show('visible');
    await vi.advanceTimersByTimeAsync(2999);
    expect(post).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(post).toHaveBeenCalledWith(`/sessions/${detail.entry.id}/seen`, { stationUuid: 'st-2' });
  });

  it('encodes ids it puts into a path', async () => {
    await store().open('../dirs/recent');
    expect(get).toHaveBeenCalledWith('/sessions/..%2Fdirs%2Frecent');
    expect(get).toHaveBeenCalledWith('/sessions/..%2Fdirs%2Frecent/timeline?limit=100');
    await store().decide('a/b', { decision: 'allow' });
    expect(post).toHaveBeenCalledWith('/permissions/a%2Fb', { decision: 'allow' });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setApiForTests } from '../api/client';
import { makeEntry } from '../test-fixtures';
import { groupEntries, resetSessionsForTests, useSessions } from './sessions';

const store = () => useSessions.getState();

describe('sessions store', () => {
  let restore = () => {};
  beforeEach(() => resetSessionsForTests());
  afterEach(() => restore());

  it('grouped() orders groups by attention and drops empty ones', () => {
    const entries = [
      makeEntry({ attention: 'quiet' }),
      makeEntry({ attention: 'working' }),
      makeEntry({ attention: 'needs_you' }),
      makeEntry({ attention: 'failed' }),
      makeEntry({ attention: 'needs_you' }),
    ];
    store().apply({ type: 'sessions.changed', entries, removed: [] });
    const groups = store().grouped();
    expect(groups.map((g) => g.attention)).toEqual(['needs_you', 'failed', 'working', 'quiet']);
    expect(groups[0]!.entries).toHaveLength(2);
  });

  it('orders a group pinned first, then most recently updated', () => {
    const old = makeEntry({ attention: 'ready', updatedAt: 10 });
    const recent = makeEntry({ attention: 'ready', updatedAt: 30 });
    const pinned = makeEntry({ attention: 'ready', updatedAt: 5, pinned: true });
    const groups = groupEntries({ [old.id]: old, [recent.id]: recent, [pinned.id]: pinned }, store().filters);
    expect(groups[0]!.entries.map((e) => e.id)).toEqual([pinned.id, recent.id, old.id]);
  });

  it('hides programmatic and archived sessions until asked, and filters by project', () => {
    const plain = makeEntry({ project: 'alpha' });
    const batch = makeEntry({ origin: 'programmatic', project: 'alpha' });
    const filed = makeEntry({ archived: true, project: 'beta' });
    store().apply({ type: 'sessions.changed', entries: [plain, batch, filed], removed: [] });
    const ids = () => store().grouped().flatMap((g) => g.entries.map((e) => e.id));
    expect(ids()).toEqual([plain.id]);
    useSessions.setState({ filters: { project: null, programmatic: true, archived: true } });
    expect(ids().sort()).toEqual([plain.id, batch.id, filed.id].sort());
    useSessions.setState({ filters: { project: 'beta', programmatic: true, archived: true } });
    expect(ids()).toEqual([filed.id]);
  });

  it('apply(sessions.changed) upserts and removes without mutating', () => {
    const a = makeEntry({ title: 'A' });
    const b = makeEntry({ title: 'B' });
    store().apply({ type: 'sessions.changed', entries: [a, b], removed: [] });
    const before = store().entries;
    store().apply({ type: 'sessions.changed', entries: [{ ...a, title: 'A2' }], removed: [b.id] });
    expect(store().entries).toEqual({ [a.id]: { ...a, title: 'A2' } });
    expect(before[a.id]!.title).toBe('A');
    expect(Object.keys(before)).toHaveLength(2);
  });

  it('ignores events that do not concern the index', () => {
    const before = store().entries;
    store().apply({ type: 'summary.failed', sessionId: 'x', message: 'no' });
    expect(store().entries).toBe(before);
  });

  it('titles the document with the needs-you count', () => {
    expect(document.title).toBe('Atrium');
    const entries = [
      makeEntry({ attention: 'needs_you' }),
      makeEntry({ attention: 'needs_you' }),
      makeEntry({ attention: 'needs_you', archived: true }),
      makeEntry({ attention: 'working' }),
    ];
    store().apply({ type: 'sessions.changed', entries, removed: [] });
    expect(document.title).toBe('(2) Atrium');
    store().apply({ type: 'sessions.changed', entries: [], removed: entries.map((e) => e.id) });
    expect(document.title).toBe('Atrium');
  });

  it('load() fetches the index with the active includes and replaces entries', async () => {
    const stale = makeEntry();
    const fresh = makeEntry();
    const get = vi.fn(async () => [fresh]);
    restore = setApiForTests({ get: get as never });
    store().apply({ type: 'sessions.changed', entries: [stale], removed: [] });
    await store().load();
    expect(get).toHaveBeenCalledWith('/sessions');
    expect(store().loaded).toBe(true);
    expect(Object.keys(store().entries)).toEqual([fresh.id]);

    await store().setFilters({ programmatic: true, archived: true });
    expect(get).toHaveBeenLastCalledWith('/sessions?include=programmatic,archived');
  });

  it('load() keeps the last data and records the error when the server fails', async () => {
    const kept = makeEntry();
    store().apply({ type: 'sessions.changed', entries: [kept], removed: [] });
    restore = setApiForTests({
      get: (async () => {
        throw new ApiError({ code: 'network', message: 'down', status: 0 });
      }) as never,
    });
    await store().load();
    expect(store().loadError?.code).toBe('network');
    expect(Object.keys(store().entries)).toEqual([kept.id]);
  });

  it('load() rejects a reply that is not a list of sessions', async () => {
    restore = setApiForTests({ get: (async () => [{ id: 1 }]) as never });
    await store().load();
    expect(store().loadError?.code).toBe('bad_response');
    expect(store().loaded).toBe(false);
  });

  it('a slow earlier load cannot overwrite a later one', async () => {
    const stale = makeEntry({ title: 'From the first request' });
    const fresh = makeEntry({ title: 'From the second request' });
    const replies: Array<(value: unknown) => void> = [];
    restore = setApiForTests({ get: (() => new Promise((resolve) => { replies.push(resolve); })) as never });
    const first = store().load();
    const second = store().load();
    replies[1]!([fresh]);
    await second;
    replies[0]!([stale]);
    await first;
    expect(Object.keys(store().entries)).toEqual([fresh.id]);
    expect(store().loaded).toBe(true);
  });

  it('an event that arrives while a load is in flight survives the reply', async () => {
    const listed = makeEntry({ title: 'Listed', attention: 'quiet' });
    const born = makeEntry({ title: 'Started meanwhile' });
    const gone = makeEntry({ title: 'Removed meanwhile' });
    let reply: (value: unknown) => void = () => {};
    restore = setApiForTests({ get: (() => new Promise((resolve) => { reply = resolve; })) as never });
    const loading = store().load();
    store().apply({ type: 'sessions.changed', entries: [born, { ...listed, attention: 'needs_you' }], removed: [gone.id] });
    // The reply is a snapshot from before those events.
    reply([listed, gone]);
    await loading;
    expect(Object.keys(store().entries).sort()).toEqual([listed.id, born.id].sort());
    expect(store().entries[listed.id]?.attention).toBe('needs_you');
    // Once nothing is in flight, later loads are not haunted by old events.
    restore();
    restore = setApiForTests({ get: (async () => [listed]) as never });
    await store().load();
    expect(Object.keys(store().entries)).toEqual([listed.id]);
  });

  it('a stale failure does not replace a newer success', async () => {
    const fresh = makeEntry();
    const calls: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
    restore = setApiForTests({ get: (() => new Promise((resolve, reject) => { calls.push({ resolve, reject }); })) as never });
    const first = store().load();
    const second = store().load();
    calls[1]!.resolve([fresh]);
    await second;
    calls[0]!.reject(new ApiError({ code: 'network', message: 'down', status: 0 }));
    await first;
    expect(store().loadError).toBeNull();
  });
});

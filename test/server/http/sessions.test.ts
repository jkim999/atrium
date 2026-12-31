import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionDetailSchema, SessionEntrySchema, TimelineItemSchema } from '../../../shared/schema';
import { startTestServer, until, type TestServer } from './helpers';

let s: TestServer;
afterEach(async () => {
  await s?.stop();
});

describe('GET /api/sessions', () => {
  it('lists the fixture sessions without programmatic ones', async () => {
    s = await startTestServer();
    const r = await s.api('/api/sessions');
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const ids = r.body.data.map((e: { id: string }) => e.id);
    expect(ids).toContain(s.ids.plain);
    expect(ids).not.toContain(s.ids.programmatic);
    for (const e of r.body.data) expect(SessionEntrySchema.safeParse(e).success).toBe(true);
  });

  it('includes programmatic sessions with ?include=programmatic', async () => {
    s = await startTestServer();
    const r = await s.api('/api/sessions?include=programmatic');
    expect(r.body.data.map((e: { id: string }) => e.id)).toContain(s.ids.programmatic);
  });

  it('includes archived sessions only on request', async () => {
    s = await startTestServer();
    expect((await s.api(`/api/sessions/${s.ids.plain}`, { method: 'PATCH', body: { archived: true } })).status).toBe(200);
    const hidden = await s.api('/api/sessions');
    expect(hidden.body.data.map((e: { id: string }) => e.id)).not.toContain(s.ids.plain);
    const shown = await s.api('/api/sessions?include=archived,programmatic');
    expect(shown.body.data.map((e: { id: string }) => e.id)).toContain(s.ids.plain);
  });

  it('rejects an unknown include value', async () => {
    s = await startTestServer();
    expect((await s.api('/api/sessions?include=everything')).status).toBe(400);
  });
});

describe('GET /api/sessions/:id', () => {
  it('returns a SessionDetail with empty visuals and permissions', async () => {
    s = await startTestServer();
    const r = await s.api(`/api/sessions/${s.ids.plain}`);
    expect(r.status).toBe(200);
    const detail = SessionDetailSchema.parse(r.body.data);
    expect(detail.entry.id).toBe(s.ids.plain);
    expect(detail.visuals).toEqual([]);
    expect(detail.unreadableVisuals).toEqual([]);
    expect(detail.pendingPermissions).toEqual([]);
    expect(detail.brief.stations.length).toBe(3);
  });

  it('rejects a path-like id with 400 bad_id', async () => {
    s = await startTestServer();
    for (const bad of ['..%2Fx', 'not-a-uuid', '%2e%2e%2f%2e%2e%2fetc%2fpasswd', 'DEADBEEF-0000-4000-8000-000000000000']) {
      const r = await s.api(`/api/sessions/${bad}`);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('bad_id');
    }
  });

  it('returns 404 for an unknown well-formed id', async () => {
    s = await startTestServer();
    const r = await s.api('/api/sessions/deadbeef-0000-4000-8000-000000000000');
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('not_found');
  });

  it('uses the optional hub and canvas when given', async () => {
    const perm = { id: 'p1', sessionId: 'x', at: 1, toolName: 'Bash', kind: 'tool', inputSummary: 'ls', input: {}, allowAlways: true };
    s = await startTestServer({
      hub: { pendingPermissions: () => [perm as never] },
      canvas: { list: async () => ({ visuals: [], unreadable: [{ id: 'v1', raw: '{' }] }) },
    });
    const r = await s.api(`/api/sessions/${s.ids.plain}`);
    expect(r.body.data.pendingPermissions).toHaveLength(1);
    expect(r.body.data.unreadableVisuals).toEqual([{ id: 'v1', raw: '{' }]);
  });
});

describe('GET /api/sessions/:id/timeline', () => {
  async function full(): Promise<{ id: string }[]> {
    const r = await s.api(`/api/sessions/${s.ids.plain}/timeline?limit=500`);
    return r.body.data;
  }

  it('returns the last N items oldest-first, and the page before a cursor', async () => {
    s = await startTestServer();
    const all = await full();
    expect(all.length).toBeGreaterThan(4);
    for (const i of all) expect(TimelineItemSchema.safeParse(i).success).toBe(true);

    const last = await s.api(`/api/sessions/${s.ids.plain}/timeline?limit=2`);
    expect(last.body.data.map((i: { id: string }) => i.id)).toEqual(all.slice(-2).map((i) => i.id));

    const first = last.body.data[0].id;
    const prev = await s.api(`/api/sessions/${s.ids.plain}/timeline?limit=2&before=${encodeURIComponent(first)}`);
    expect(prev.body.data.map((i: { id: string }) => i.id)).toEqual(all.slice(-4, -2).map((i) => i.id));
  });

  it('returns what is left when the cursor is near the start, and [] at the start', async () => {
    s = await startTestServer();
    const all = await full();
    const near = await s.api(`/api/sessions/${s.ids.plain}/timeline?limit=500&before=${encodeURIComponent(all[2]!.id)}`);
    expect(near.body.data).toHaveLength(2);
    const none = await s.api(`/api/sessions/${s.ids.plain}/timeline?before=${encodeURIComponent(all[0]!.id)}`);
    expect(none.body.data).toEqual([]);
  });

  it('answers an unknown cursor with 400 bad_cursor', async () => {
    s = await startTestServer();
    const r = await s.api(`/api/sessions/${s.ids.plain}/timeline?before=nope`);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('bad_cursor');
  });

  it('validates the limit and defaults to 200', async () => {
    s = await startTestServer();
    for (const bad of ['0', '501', 'abc', '1.5']) {
      expect((await s.api(`/api/sessions/${s.ids.plain}/timeline?limit=${bad}`)).status).toBe(400);
    }
    expect((await s.api(`/api/sessions/${s.ids.plain}/timeline`)).status).toBe(200);
    expect((await s.api(`/api/sessions/deadbeef-0000-4000-8000-000000000000/timeline`)).status).toBe(404);
  });
});

describe('POST /api/sessions/:id/seen', () => {
  it('marks the last station seen and returns the refreshed entry', async () => {
    s = await startTestServer();
    const detail = await s.api(`/api/sessions/${s.ids.plain}`);
    const stations = detail.body.data.brief.stations;
    const r = await s.api(`/api/sessions/${s.ids.plain}/seen`, { body: { stationUuid: stations.at(-1).uuid } });
    expect(r.status).toBe(200);
    expect(r.body.data.unseenStations).toBe(0);
    expect(s.state.seenOf(s.ids.plain)?.stationUuid).toBe(stations.at(-1).uuid);
    const cleared = await s.api(`/api/sessions/${s.ids.plain}/seen`, { body: { stationUuid: null } });
    expect(cleared.status).toBe(200);
    expect(s.state.seenOf(s.ids.plain)).toBeNull();
  });

  it('404s for an unknown session and 400s a bad id', async () => {
    s = await startTestServer();
    const unknown = await s.api('/api/sessions/deadbeef-0000-4000-8000-000000000000/seen', { body: { stationUuid: null } });
    expect(unknown.status).toBe(404);
    expect((await s.api('/api/sessions/zzz/seen', { body: { stationUuid: null } })).body.error.code).toBe('bad_id');
  });
});

describe('PATCH /api/sessions/:id', () => {
  it('pins, and renames through the injected rename', async () => {
    const calls: Array<[string, string]> = [];
    s = await startTestServer({ rename: async (id, title) => void calls.push([id, title]) });
    const pin = await s.api(`/api/sessions/${s.ids.plain}`, { method: 'PATCH', body: { pinned: true } });
    expect(pin.body.data.pinned).toBe(true);
    const ren = await s.api(`/api/sessions/${s.ids.plain}`, { method: 'PATCH', body: { title: 'New name' } });
    expect(ren.status).toBe(200);
    expect(calls).toEqual([[s.ids.plain, 'New name']]);
  });

  it('rejects an empty patch, an empty title, and a failing rename', async () => {
    s = await startTestServer({
      rename: async () => {
        throw new Error('sdk down');
      },
    });
    expect((await s.api(`/api/sessions/${s.ids.plain}`, { method: 'PATCH', body: {} })).status).toBe(400);
    expect((await s.api(`/api/sessions/${s.ids.plain}`, { method: 'PATCH', body: { title: '' } })).status).toBe(400);
    const r = await s.api(`/api/sessions/${s.ids.plain}`, { method: 'PATCH', body: { title: 'x' } });
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe('rename_failed');
  });
});

describe('GET /api/dirs/recent', () => {
  it('lists the working directories of the sessions', async () => {
    s = await startTestServer();
    const r = await s.api('/api/dirs/recent');
    expect(r.body.data).toEqual(expect.arrayContaining(['/work/alpha', '/work/beta', '/work/gamma']));
  });
});

describe('brief watches follow subscriptions, not reads', () => {
  it('a detail GET with no subscriber does not watch the brief', async () => {
    s = await startTestServer();
    const watch = vi.spyOn(s.index, 'watchBrief');
    expect((await s.api(`/api/sessions/${s.ids.plain}`)).status).toBe(200);
    expect(watch).not.toHaveBeenCalled();
  });

  it('a GET that finishes after the unsubscribe leaves nothing watched', async () => {
    s = await startTestServer();
    const watch = vi.spyOn(s.index, 'watchBrief');
    const unwatch = vi.spyOn(s.index, 'unwatchBrief');
    const ws = await s.connect();
    ws.send(JSON.stringify({ type: 'auth', token: s.token }));
    ws.send(JSON.stringify({ type: 'subscribe', sessionId: s.ids.plain }));
    await until(() => watch.mock.calls.length === 1);
    ws.send(JSON.stringify({ type: 'unsubscribe', sessionId: s.ids.plain }));
    await until(() => unwatch.mock.calls.length === 1);
    await s.api(`/api/sessions/${s.ids.plain}`);
    expect(watch).toHaveBeenCalledTimes(1);
    ws.close();
  });
});

describe('/api/settings', () => {
  it('reads the settings, turns automatic summaries off, and keeps that across a read', async () => {
    s = await startTestServer();
    expect((await s.api('/api/settings')).body.data).toEqual({ autoSummary: true, builds: true });
    const off = await s.api('/api/settings', { method: 'PATCH', body: { autoSummary: false } });
    expect(off.status).toBe(200);
    expect(off.body.data).toEqual({ autoSummary: false, builds: true });
    expect((await s.api('/api/settings')).body.data).toEqual({ autoSummary: false, builds: true });
  });

  it('refuses a body that is not a setting', async () => {
    s = await startTestServer();
    expect((await s.api('/api/settings', { method: 'PATCH', body: { autoSummary: 'no' } })).status).toBe(400);
    expect((await s.api('/api/settings', { method: 'PATCH', body: {} })).status).toBe(400);
  });
});

describe('PATCH /api/sessions/:id — moving', () => {
  const patch = (id: string, body: unknown) => s.api(`/api/sessions/${id}`, { method: 'PATCH', body });

  it('moves a session between groups and within one; marking it unseen brings it out of Quiet', async () => {
    s = await startTestServer();
    const id = s.ids.plain;
    expect((await patch(id, { place: 'needs_you', sortAt: 12.5 })).body.data).toMatchObject({ attention: 'needs_you', sortAt: 12.5 });
    expect((await patch(id, { place: 'quiet' })).body.data).toMatchObject({ attention: 'quiet', sortAt: 12.5, unseenStations: 0 });
    const back = await s.api(`/api/sessions/${id}/seen`, { body: { stationUuid: null } });
    expect(back.body.data).toMatchObject({ attention: 'ready', unseenStations: 1 });
  });

  it('refuses a group that cannot be chosen', async () => {
    s = await startTestServer();
    expect((await patch(s.ids.plain, { place: 'working' })).status).toBe(400);
  });
});

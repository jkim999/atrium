import { afterEach, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { collect, until } from '../http/helpers';
import { deltasOf, startRunServer, streamedItems, type RunServer } from './helpers';

let s: RunServer;
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const w of sockets.splice(0)) w.terminate();
  await s?.stop();
});

async function create(prompt: string): Promise<string> {
  const res = await s.api('/api/sessions', { body: { cwd: s.cwd, prompt } });
  expect(res.status).toBe(200);
  return res.body.data.id as string;
}

const idle = (id: string): Promise<boolean> => until(() => s.runner.has(id) && !s.runner.busy(id), 5000);
const entryOf = async (id: string): Promise<Record<string, unknown>> => (await s.api(`/api/sessions/${id}`)).body.data.entry;

async function subscribed(id: string): Promise<Array<Record<string, any>>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const ws = await s.connect();
  sockets.push(ws);
  const got = collect(ws);
  ws.send(JSON.stringify({ type: 'auth', token: s.token }));
  await until(() => s.sockets.authedCount > 0);
  ws.send(JSON.stringify({ type: 'subscribe', sessionId: id }));
  await until(() => s.sockets.subscriberCount(id) > 0);
  return got;
}

describe('creating and running a session', () => {
  it('returns an atrium entry; the stream and GET timeline agree item for item', async () => {
    s = await startRunServer({ standard: false });
    const res = await s.api('/api/sessions', { body: { cwd: s.cwd, prompt: 'hello' } });
    expect(res.status).toBe(200);
    const entry = res.body.data;
    expect(entry).toMatchObject({ origin: 'atrium', live: 'atrium' });
    await idle(entry.id);
    const kinds = s.events.filter((e) => 'sessionId' in e && e.sessionId === entry.id).map((e) => e.type);
    expect(kinds.filter((kind) => kind !== 'session.activity')[0]).toBe('timeline.items');
    expect(kinds).toContain('timeline.delta');
    expect(deltasOf(s.events, entry.id)).toBe('Done: hello');
    const timeline = await until(async () => {
      const t = await s.api(`/api/sessions/${entry.id}/timeline`);
      return t.body.data.length === streamedItems(s.events, entry.id).length && t.body.data;
    });
    expect(timeline.map((i: { id: string }) => i.id)).toEqual(streamedItems(s.events, entry.id).map((i) => i.id));
    expect(timeline[0]).toMatchObject({ type: 'user', text: 'hello', kind: 'prompt' });
  });

  it('a subscribed socket receives items, then deltas that spell the reply', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    expect((await s.api(`/api/sessions/${id}/continue`, { body: {} })).body.data).toMatchObject({ live: 'atrium' });
    const got = await subscribed(id);
    const sent = await s.api(`/api/sessions/${id}/messages`, { body: { text: 'hello' } });
    expect(sent.body.data.uuid).toMatch(/^[0-9a-f-]{36}$/);
    await until(() => got.some((m) => m.type === 'timeline.items' && m.items.some((i: { text?: string }) => i.text === 'Done: hello')));
    const firstDelta = got.findIndex((m) => m.type === 'timeline.delta');
    expect(got.findIndex((m) => m.type === 'timeline.items')).toBeLessThan(firstDelta);
    expect(got.filter((m) => m.type === 'timeline.delta').map((m) => m.text).join('')).toBe('Done: hello');
  });

  it('bad_cwd for a missing or relative path', async () => {
    s = await startRunServer({ standard: false });
    expect((await s.api('/api/sessions', { body: { cwd: '/no/such/dir', prompt: 'x' } })).body.error.code).toBe('bad_cwd');
    expect((await s.api('/api/sessions', { body: { cwd: 'relative', prompt: 'x' } })).status).toBe(400);
  });
});

describe('permissions', () => {
  it('permission -> requested (npm test), needs_you, allow -> allowed and the turn completes', async () => {
    s = await startRunServer({ standard: false });
    const id = await create('ask permission');
    const requested = await s.waitFor('permission.requested');
    expect(requested.request).toMatchObject({ sessionId: id, toolName: 'Bash', kind: 'tool', inputSummary: 'npm test', allowAlways: true });
    await until(async () => (await entryOf(id)).attention === 'needs_you');
    expect((await s.api(`/api/sessions/${id}`)).body.data.pendingPermissions.map((r: { id: string }) => r.id)).toEqual([requested.request.id]);
    expect((await s.api(`/api/permissions/${requested.request.id}`, { body: { decision: 'allow' } })).status).toBe(200);
    expect((await s.waitFor('permission.resolved')).outcome).toBe('allowed');
    await idle(id);
    expect(streamedItems(s.events, id).at(-1)).toMatchObject({ type: 'assistant_text', text: 'The tests pass.' });
    await until(async () => (await entryOf(id)).attention !== 'needs_you');
  });

  it('deny with a note -> the reply mentions the note', async () => {
    s = await startRunServer({ standard: false });
    const id = await create('permission please');
    const { request } = await s.waitFor('permission.requested');
    await s.api(`/api/permissions/${request.id}`, { body: { decision: 'deny', note: 'use pnpm instead' } });
    expect((await s.waitFor('permission.resolved')).outcome).toBe('denied');
    await idle(id);
    expect(JSON.stringify(streamedItems(s.events, id).at(-1))).toContain('use pnpm instead');
  });

  it('question -> kind question; answers come back keyed by the question text', async () => {
    s = await startRunServer({ standard: false });
    const id = await create('one question');
    const { request } = await s.waitFor('permission.requested');
    expect(request.kind).toBe('question');
    expect(request.questions?.[0]).toMatchObject({ question: 'Which database should it use?', options: [{ label: 'SQLite' }, { label: 'Postgres' }] });
    await until(async () => (await entryOf(id)).standing === 'Which database should it use?' || (await entryOf(id)).attention === 'needs_you');
    await s.api(`/api/permissions/${request.id}`, { body: { decision: 'allow', answers: { 'Which database should it use?': 'SQLite' } } });
    await idle(id);
    const tool = streamedItems(s.events, id).find((i) => i.type === 'tool');
    expect(tool).toMatchObject({ name: 'AskUserQuestion', status: 'ok' });
    expect(tool?.type === 'tool' && tool.result).toContain('"Which database should it use?"="SQLite"');
  });

  it('interrupt cancels a parked permission; a late answer gets 404', async () => {
    s = await startRunServer({ standard: false });
    const id = await create('permission');
    const { request } = await s.waitFor('permission.requested');
    expect((await s.api(`/api/sessions/${id}/interrupt`, { body: {} })).status).toBe(200);
    expect((await s.waitFor('permission.resolved')).outcome).toBe('cancelled');
    const late = await s.api(`/api/permissions/${request.id}`, { body: { decision: 'allow' } });
    expect(late.status).toBe(404);
    expect(late.body.error.code).toBe('no_such_request');
    await idle(id);
    expect((await s.api(`/api/sessions/${id}`)).body.data.pendingPermissions).toEqual([]);
  });

  it('unknown request id -> 404 no_such_request', async () => {
    s = await startRunServer({ standard: false });
    const res = await s.api('/api/permissions/nope', { body: { decision: 'deny' } });
    expect(res.body.error.code).toBe('no_such_request');
  });
});

describe('interrupts, failures, continue and fork', () => {
  it('slow + interrupt -> last station outcome interrupted', async () => {
    s = await startRunServer({ standard: false, slowMs: 3000 });
    const id = await create('go slow');
    await s.waitFor('timeline.delta', (e) => e.sessionId === id);
    await s.api(`/api/sessions/${id}/interrupt`, { body: {} });
    await idle(id);
    const outcome = await until(async () => {
      const stations = (await s.api(`/api/sessions/${id}`)).body.data.brief.stations;
      return stations.at(-1)?.outcome === 'interrupted' && 'interrupted';
    });
    expect(outcome).toBe('interrupted');
  });

  it('fail -> one error notice and attention failed', async () => {
    s = await startRunServer({ standard: false });
    const id = await create('fail this');
    await idle(id);
    const notices = streamedItems(s.events, id).filter((i) => i.type === 'notice');
    expect(notices).toEqual([expect.objectContaining({ level: 'error', text: 'API Error: simulated failure' })]);
    await until(async () => (await entryOf(id)).attention === 'failed');
  });

  it('a driver crash -> an error notice, the session is dropped and shows as not live', async () => {
    s = await startRunServer({ standard: false });
    const id = await create('crash now');
    await until(() => !s.runner.has(id));
    expect(streamedItems(s.events, id).find((i) => i.type === 'notice')).toMatchObject({ level: 'error', text: 'Claude Code stopped unexpectedly.' });
    await until(async () => (await entryOf(id)).live === 'none');
  });

  it('continue on a non-live fixture session, then send appends a station', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    const before = (await entryOf(id)).stationCount as number;
    expect((await s.api(`/api/sessions/${id}/messages`, { body: { text: 'x' } })).body.error.code).toBe('not_live');
    const cont = await s.api(`/api/sessions/${id}/continue`, { body: {} });
    expect(cont.body.data).toMatchObject({ id, live: 'atrium' });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'one more thing' } });
    await until(async () => (await entryOf(id)).stationCount === before + 1);
  });

  it('fork returns a different id that becomes a session of its own', async () => {
    s = await startRunServer();
    const before = (await entryOf(s.ids.plain)).stationCount as number;
    const res = await s.api(`/api/sessions/${s.ids.plain}/fork`, { body: { text: 'try another way' } });
    const forkId = res.body.data.id;
    expect(forkId).not.toBe(s.ids.plain);
    // The fork exists from its first message on: the source's turns plus that one.
    expect(res.body.data).toMatchObject({ origin: 'atrium', live: 'atrium', stationCount: before + 1 });
    expect((await entryOf(s.ids.plain)).stationCount).toBe(before);
  });

  it('a fork is titled after its source, marked as a fork; a fork of a fork is not marked twice', async () => {
    s = await startRunServer();
    const source = (await entryOf(s.ids.plain)).title as string;
    const fork = (await s.api(`/api/sessions/${s.ids.plain}/fork`, { body: { text: 'try another way' } })).body.data;
    expect(fork.title).toBe(`${source} (fork)`);
    expect((await entryOf(s.ids.plain)).title).toBe(source);
    const again = (await s.api(`/api/sessions/${fork.id}/fork`, { body: { text: 'and another' } })).body.data;
    expect(again.title).toBe(`${source} (fork)`);
  });

  it('fork without a first message is refused: a fork has no transcript until it has a turn', async () => {
    s = await startRunServer();
    expect((await s.api(`/api/sessions/${s.ids.plain}/fork`, { body: {} })).status).toBe(400);
  });

  it('continue/fork of an unknown session -> 404; bad id -> 400', async () => {
    s = await startRunServer({ standard: false });
    const unknown = '99999999-9999-4999-8999-999999999999';
    expect((await s.api(`/api/sessions/${unknown}/continue`, { body: {} })).status).toBe(404);
    expect((await s.api(`/api/sessions/${unknown}/fork`, { body: { text: 'go' } })).status).toBe(404);
    expect((await s.api('/api/sessions/nope/interrupt', { body: {} })).body.error.code).toBe('bad_id');
  });
});

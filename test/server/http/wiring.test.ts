/**
 * The parts joined in startServer, end to end over HTTP and WebSocket on the fake driver:
 * canvas tools reach the store, the store reaches subscribers, feedback reaches the session,
 * summaries run through the driver's oneShot, and new sessions are navigable at once.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import type { StartOptions as DriverStart } from '../../../server/run/driver';
import { FakeDriver } from '../../../server/run/fake-driver';
import { CANVAS_GUIDE } from '../../../server/canvas/guide';
import { startRunServer, streamedItems, type RunServer } from '../run/helpers';
import { collect, until } from './helpers';

let s: RunServer;
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const w of sockets.splice(0)) w.terminate();
  await s?.stop();
});

type Msg = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function subscribed(id: string): Promise<Msg[]> {
  const ws = await s.connect();
  sockets.push(ws);
  const got = collect(ws);
  ws.send(JSON.stringify({ type: 'auth', token: s.token }));
  await until(() => s.sockets.authedCount > 0);
  ws.send(JSON.stringify({ type: 'subscribe', sessionId: id }));
  await until(() => s.sockets.subscriberCount(id) > 0);
  return got;
}

async function create(prompt: string): Promise<string> {
  const res = await s.api('/api/sessions', { body: { cwd: s.cwd, prompt } });
  expect(res.status).toBe(200);
  return res.body.data.id as string;
}

const idle = (id: string): Promise<boolean> => until(() => s.runner.has(id) && !s.runner.busy(id), 5000);
const detail = async (id: string): Promise<Msg> => (await s.api(`/api/sessions/${id}`)).body.data;

describe('wiring in startServer', () => {
  it('passes the canvas tools and guide to every driver start', async () => {
    const starts: DriverStart[] = [];
    let inner: FakeDriver | null = null;
    s = await startRunServer({
      standard: false,
      setup: (homes) => {
        inner = new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 5 });
      },
      driver: {
        start: (o) => {
          starts.push(o);
          return (inner as FakeDriver).start(o);
        },
        oneShot: (o) => (inner as FakeDriver).oneShot(o),
      },
    });
    await create('hello');
    expect(starts[0]?.systemAppend).toBe(CANVAS_GUIDE);
    expect(starts[0]?.tools.map((t) => t.name)).toEqual(
      ['draw_diagram', 'draw_plan', 'draw_options', 'draw_sequence', 'draw_table', 'update_visual', 'read_canvas'],
    );
  });

  it('a new session is navigable as soon as POST /sessions answers', async () => {
    s = await startRunServer({ standard: false });
    const res = await s.api('/api/sessions', { body: { cwd: s.cwd, prompt: 'hello there' } });
    expect(res.body.data).toMatchObject({ origin: 'atrium', live: 'atrium', title: 'hello there', unseenStations: 0 });
    const d = await s.api(`/api/sessions/${res.body.data.id}`);
    expect(d.status).toBe(200);
    expect(d.body.data.entry.id).toBe(res.body.data.id);
  });

  it('draw a diagram: the visual is in the detail and pushed to subscribers as visual.changed', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    const got = await subscribed(id);
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'draw a diagram' } });
    const changed = await until(() => got.find((m) => m.type === 'visual.changed'), 5000);
    expect(changed.visual).toMatchObject({ kind: 'diagram', title: 'Auth service', revision: 1, origin: 'agent' });
    await idle(id);
    const d = await detail(id);
    expect(d.visuals).toHaveLength(1);
    expect(d.unreadableVisuals).toEqual([]);
    expect(streamedItems(s.events, id).find((i) => i.type === 'tool')).toMatchObject({ status: 'ok' });
  });

  it('asking about a node sends a [canvas] message the fake answers with Noted:', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'draw a diagram' } });
    await idle(id);
    await until(async () => (await detail(id)).visuals.length === 1);
    const visual = (await detail(id)).visuals[0];
    const res = await s.api(`/api/sessions/${id}/canvas/feedback`, {
      body: { visualId: visual.id, action: { type: 'ask', target: { kind: 'node', id: 'tokens' }, text: 'why separate?' } },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.uuid).toMatch(/^[0-9a-f-]{36}$/);
    await until(() => streamedItems(s.events, id).some((i) => i.type === 'assistant_text' && i.text.startsWith('Noted:')), 5000);
    const chip = streamedItems(s.events, id).find((i) => i.id === res.body.data.uuid);
    expect(chip).toMatchObject({ type: 'user', kind: 'canvas' });
  });

  it('feedback to a session not running in Atrium is 409 not_running', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'draw a diagram' } });
    await idle(id);
    const visual = (await until(async () => (await detail(id)).visuals[0])) as Msg;
    s.runner.shutdown();
    const res = await s.api(`/api/sessions/${id}/canvas/feedback`, {
      body: { visualId: visual.id, action: { type: 'ask', target: { kind: 'visual' }, text: 'hi' } },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('not_running');
  });

  it('owner delete removes the visual; the detail no longer lists it', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'draw a diagram' } });
    await idle(id);
    const visual = (await until(async () => (await detail(id)).visuals[0])) as Msg;
    const res = await s.api(`/api/sessions/${id}/visuals/${visual.id}`, { method: 'DELETE' });
    expect(res.body).toEqual({ ok: true, data: [] });
    expect((await detail(id)).visuals).toEqual([]);
  });

  it('the detail lists a parked permission request', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'please ask permission' } });
    const pending = await until(async () => (await detail(id)).pendingPermissions[0] as Msg | undefined, 5000);
    expect(pending).toMatchObject({ toolName: 'Bash', sessionId: id, allowAlways: true });
    expect((await detail(id)).entry.attention).toBe('needs_you');
  });

  it('POST summary runs through the driver oneShot and pushes summary.ready', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    const got = await subscribed(id);
    const res = await s.api(`/api/sessions/${id}/summary`, { body: {} });
    expect(res.status).toBe(202);
    const ready = await until(() => got.find((m) => m.type === 'summary.ready'), 5000);
    expect(ready.summary).toMatchObject({ model: 'claude-haiku-5-5' });
    expect(ready.summary.headline.length).toBeGreaterThan(0);
    expect((await detail(id)).brief.summary).toMatchObject({ headline: ready.summary.headline });
  });

  it('opening a session with two finished stations requests a summary automatically', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await detail(id);
    await until(async () => (await detail(id)).brief.summary !== null, 5000);
  });
});

describe('station peek for row tips', () => {
  it('GET stations returns the brief stations without requesting a summary', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    const got = await subscribed(id);
    const res = await s.api(`/api/sessions/${id}/stations`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(3);
    await new Promise((r) => setTimeout(r, 100));
    expect(got.some((m) => m.type === 'summary.ready')).toBe(false);
    expect((await s.api('/api/sessions/nope/stations')).status).toBe(400);
  });
});

describe('rename on a non-default Claude home', () => {
  it('PATCH title appends a custom-title line the index picks up', async () => {
    s = await startRunServer();
    const res = await s.api(`/api/sessions/${s.ids.plain}`, { method: 'PATCH', body: { title: 'Renamed by owner' } });
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Renamed by owner');
  });
});

import { Hono } from 'hono';
import { ZodError } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasStore } from '../../../server/canvas/store';
import { HttpError, fail } from '../../../server/http/envelope';
import { registerCanvasRoutes, visualsForDetail } from '../../../server/http/routes-canvas';
import type { DiagramSpec, OptionsSpec, ServerEvent } from '../../../shared/schema';
import { SID, tempStore } from './helpers';

// Auth, Host/Origin and body limits live in createApp's guards and are covered by Task 5's tests;
// this bare app installs only an error handler equivalent to app.ts's.
let ctx: ReturnType<typeof tempStore>;
afterEach(() => ctx?.cleanup());

const dspec: DiagramSpec = {
  direction: 'LR',
  nodes: [{ id: 'gw', label: 'Gateway', kind: 'service' }, { id: 'db', label: 'DB', kind: 'store' }],
  edges: [{ id: 'gw->db', from: 'gw', to: 'db', kind: 'data' }],
  groups: [],
};
const ospec: OptionsSpec = {
  question: 'Which store?',
  options: [
    { id: 'pg', title: 'Postgres', summary: 's', pros: [], cons: [] },
    { id: 'sq', title: 'SQLite', summary: 's', pros: [], cons: [] },
  ],
};

type SendImpl = (id: string, text: string) => { uuid: string } | Promise<{ uuid: string }>;

function build(running = true, sendImpl?: SendImpl, known?: (id: string) => boolean) {
  ctx = tempStore();
  const sent: string[] = [];
  const pushed: ServerEvent[] = [];
  const app = new Hono();
  app.onError((err, c) => {
    if (err instanceof HttpError) return fail(c, err.status, err.code, err.message);
    if (err instanceof ZodError) return fail(c, 400, 'bad_request', err.issues[0]?.message ?? '');
    throw err;
  });
  registerCanvasRoutes(app, {
    canvas: ctx.store,
    hub: { has: () => running, send: (id, text) => { sent.push(text); return sendImpl?.(id, text) ?? { uuid: 'u1' }; } },
    sockets: { toSession: (_id, e) => pushed.push(e) },
    ...(known !== undefined && { known }),
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { call, sent, pushed, store: ctx.store as CanvasStore };
}

const url = (vid: string) => `/api/sessions/${SID}/visuals/${vid}`;
const fb = `/api/sessions/${SID}/canvas/feedback`;

describe('canvas routes', () => {
  it('owner PUT renames a node: revision 2, origin owner, previous kept, pushed over sockets', async () => {
    const t = build();
    const v = await t.store.createFromAgent(SID, 'diagram', 'Auth', dspec);
    t.pushed.length = 0;
    const spec = { ...dspec, nodes: [dspec.nodes[0], { ...dspec.nodes[1], label: 'Postgres' }] };
    const r = await t.call('PUT', url(v.id), { spec, baseRevision: 1 });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ revision: 2, origin: 'owner', previous: v.spec });
    expect(t.pushed).toHaveLength(1);
    expect(t.pushed[0]).toMatchObject({ type: 'visual.changed', sessionId: SID });
  });

  it('PUT 409s with the current visual after an agent revision, 400s on a bad spec, 404s unknown', async () => {
    const t = build();
    const v = await t.store.createFromAgent(SID, 'diagram', 'Auth', dspec);
    await t.store.updateFromAgent(SID, v.id, dspec);
    const conflict = await t.call('PUT', url(v.id), { spec: dspec, baseRevision: 1 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatchObject({ code: 'conflict', data: { id: v.id, revision: 2 } });
    expect((await t.call('PUT', url(v.id), { spec: { nodes: 1 }, baseRevision: 2 })).status).toBe(400);
    expect((await t.call('PUT', url('v_none'), { spec: dspec, baseRevision: 1 })).status).toBe(404);
  });

  it('send_edits sends the exact message once, then 400 no_changes', async () => {
    const t = build();
    const v = await t.store.createFromAgent(SID, 'diagram', 'Auth flow', dspec);
    const spec = { ...dspec, nodes: [dspec.nodes[0], { ...dspec.nodes[1], label: 'Postgres' }] };
    await t.call('PUT', url(v.id), { spec, baseRevision: 1 });
    const r = await t.call('POST', fb, { visualId: v.id, action: { type: 'send_edits' } });
    expect(r.status).toBe(200);
    expect(t.sent).toEqual([
      `[canvas] The user edited the diagram "Auth flow" (id ${v.id}). Their edits are now the current version; read_canvas returns it. Changes: renamed node "DB" to "Postgres". Treat these as the user's intended design.`,
    ]);
    const again = await t.call('POST', fb, { visualId: v.id, action: { type: 'send_edits' } });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('no_changes');
  });

  it('position-only edits are not changes', async () => {
    const t = build();
    const v = await t.store.createFromAgent(SID, 'diagram', 'A', dspec);
    await t.call('PUT', url(v.id), { spec: dspec, positions: { gw: { x: 5, y: 5 } }, baseRevision: 1 });
    expect((await t.call('POST', fb, { visualId: v.id, action: { type: 'send_edits' } })).body.error.code).toBe('no_changes');
  });

  it('choose sets spec.chosen as a sent owner revision and sends the sentence', async () => {
    const t = build();
    const v = await t.store.createFromAgent(SID, 'options', 'Store', ospec);
    const r = await t.call('POST', fb, { visualId: v.id, action: { type: 'choose', optionId: 'pg', note: ' cheap\n' } });
    expect(r.status).toBe(200);
    expect(t.sent).toEqual(['[canvas] For "Which store?" (id ' + v.id + ') the user chose "Postgres". Note: cheap']);
    const stored = (await t.store.get(SID, v.id))!;
    expect(stored).toMatchObject({ origin: 'owner', revision: 2 });
    expect((stored.spec as OptionsSpec).chosen).toBe('pg');
    expect(stored.agentSpec).toEqual(stored.spec);
  });

  it('ask validates text and target, and does not change the spec', async () => {
    const t = build();
    const v = await t.store.createFromAgent(SID, 'diagram', 'Auth flow', dspec);
    const ask = (target: object, text: string) => t.call('POST', fb, { visualId: v.id, action: { type: 'ask', target, text } });
    expect((await ask({ kind: 'node', id: 'gw' }, ' \n ')).status).toBe(400);
    const gone = await ask({ kind: 'node', id: 'gone' }, 'hi');
    expect(gone.status).toBe(404);
    expect(gone.body.error.code).toBe('no_such_target');
    expect((await ask({ kind: 'edge', id: 'gw->db' }, 'why\u0000   this')).status).toBe(200);
    expect(t.sent[0]).toContain('selected the edge "Gateway" → "DB" and says: why this');
    expect((await t.store.get(SID, v.id))?.revision).toBe(1);
  });

  it('approve_plan needs a plan; wrong kinds are 400', async () => {
    const t = build();
    const d = await t.store.createFromAgent(SID, 'diagram', 'A', dspec);
    expect((await t.call('POST', fb, { visualId: d.id, action: { type: 'approve_plan' } })).body.error.code).toBe('wrong_kind');
    const p = await t.store.createFromAgent(SID, 'plan', 'Roll', { phases: [] });
    expect((await t.call('POST', fb, { visualId: p.id, action: { type: 'approve_plan' } })).status).toBe(200);
    expect(t.sent[0]).toBe(`[canvas] The user approved the plan "Roll" (id ${p.id}, revision 1).`);
  });

  it('409 not_running when the hub does not hold the session, and nothing is applied', async () => {
    const t = build(false);
    const v = await t.store.createFromAgent(SID, 'options', 'Store', ospec);
    const r = await t.call('POST', fb, { visualId: v.id, action: { type: 'choose', optionId: 'pg' } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('not_running');
    expect((await t.store.get(SID, v.id))?.revision).toBe(1);
  });

  it('DELETE returns the remaining visuals', async () => {
    const t = build();
    const a = await t.store.createFromAgent(SID, 'diagram', 'A', dspec);
    const b = await t.store.createFromAgent(SID, 'diagram', 'B', dspec);
    const r = await t.call('DELETE', url(a.id));
    expect(r.body.data.map((x: { id: string }) => x.id)).toEqual([b.id]);
    expect((await t.call('DELETE', url(a.id))).status).toBe(404);
  });

  it('rejects a bad session id; visualsForDetail maps unreadable', async () => {
    const t = build();
    expect((await t.call('DELETE', '/api/sessions/nope/visuals/x')).status).toBe(400);
    expect(await visualsForDetail(t.store, SID)).toEqual({ visuals: [], unreadableVisuals: [] });
  });

  it('a choose whose send fails is not recorded as chosen', async () => {
    const t = build(true, () => { throw new HttpError(409, 'also_open', 'open in a terminal'); });
    const v = await t.store.createFromAgent(SID, 'options', 'Store', ospec);
    const r = await t.call('POST', fb, { visualId: v.id, action: { type: 'choose', optionId: 'pg' } });
    expect(r.status).toBe(409);
    const after = await t.store.get(SID, v.id);
    expect((after?.spec as OptionsSpec).chosen).toBeUndefined();
    expect(after?.agentSpec).toEqual(v.agentSpec);
  });

  it('send_edits marks as sent only the spec that was described, not an edit made during the send', async () => {
    let store: CanvasStore | null = null;
    let later: DiagramSpec | null = null;
    const t = build(true, async () => {
      const cur = await store!.get(SID, vid);
      await store!.updateFromOwner(SID, vid, later!, undefined, cur!.revision);
      return { uuid: 'u1' };
    });
    store = t.store;
    const v = await t.store.createFromAgent(SID, 'diagram', 'Auth', dspec);
    const vid = v.id;
    const first = { ...dspec, nodes: [dspec.nodes[0]!, { ...dspec.nodes[1]!, label: 'Postgres' }] };
    later = { ...dspec, nodes: [dspec.nodes[0]!, { ...dspec.nodes[1]!, label: 'MySQL' }] };
    await t.call('PUT', url(v.id), { spec: first, baseRevision: 1 });
    expect((await t.call('POST', fb, { visualId: v.id, action: { type: 'send_edits' } })).status).toBe(200);
    const again = await t.call('POST', fb, { visualId: v.id, action: { type: 'send_edits' } });
    expect(again.status).toBe(200);
    expect(t.sent[1]).toContain('"Postgres" to "MySQL"');
  });

  it('DELETE pushes visual.removed to the session', async () => {
    const t = build();
    const a = await t.store.createFromAgent(SID, 'diagram', 'A', dspec);
    t.pushed.length = 0;
    await t.call('DELETE', url(a.id));
    expect(t.pushed).toEqual([{ type: 'visual.removed', sessionId: SID, visualId: a.id }]);
  });

  it('an id the index does not know is 404 and never touches the canvas store', async () => {
    const t = build(true, undefined, () => false);
    const get = vi.spyOn(t.store, 'get');
    expect((await t.call('DELETE', url('v_x'))).status).toBe(404);
    expect((await t.call('PUT', url('v_x'), { spec: dspec, baseRevision: 1 })).status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });
});

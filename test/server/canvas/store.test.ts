import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CanvasError, CanvasStore } from '../../../server/canvas/store';
import type { DiagramSpec, Visual } from '../../../shared/schema';
import { SID, tempStore } from './helpers';

let ctx: ReturnType<typeof tempStore>;
afterEach(() => ctx?.cleanup());

const spec = (label = 'DB'): DiagramSpec => ({
  direction: 'LR',
  nodes: [{ id: 'gw', label: 'Gateway', kind: 'service' }, { id: 'db', label, kind: 'store' }],
  edges: [{ id: 'gw->db', from: 'gw', to: 'db', kind: 'data' }],
  groups: [],
});

async function seed(): Promise<Visual> {
  ctx = tempStore();
  return ctx.store.createFromAgent(SID, 'diagram', 'Auth', spec());
}

describe('CanvasStore', () => {
  it('copyTo gives a fork the source\'s visuals with their ids, and leaves a canvas that has any alone', async () => {
    const v = await seed();
    const FORK = '22222222-2222-4222-8222-222222222222';
    await ctx.store.copyTo(SID, FORK);
    expect(await ctx.store.list(FORK)).toEqual([v]);
    expect(await new CanvasStore(ctx.home).list(FORK)).toEqual([v]);
    await ctx.store.updateFromAgent(SID, v.id, spec('Renamed'), 'Renamed');
    await ctx.store.copyTo(SID, FORK);
    expect((await ctx.store.list(FORK))[0]?.title).toBe('Auth');
    await ctx.store.copyTo('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444');
    expect(await ctx.store.list('44444444-4444-4444-8444-444444444444')).toEqual([]);
  });

  it('creates at revision 1 with a v_ id, persists, and emits changed', async () => {
    ctx = tempStore();
    const events: unknown[] = [];
    ctx.store.on('changed', (e) => events.push(e));
    const v = await ctx.store.createFromAgent(SID, 'diagram', 'Auth', spec());
    expect(v).toMatchObject({ revision: 1, origin: 'agent' });
    expect(v.id).toMatch(/^v_[0-9a-z]{6}$/);
    expect(events).toEqual([{ sessionId: SID, visual: v }]);
    const fresh = new CanvasStore(ctx.home);
    expect(await fresh.list(SID)).toEqual([v]);
  });

  it('a positions-only PUT whose spec has its keys in another order is still not an edit', async () => {
    const v = await seed();
    const updated = await ctx.store.updateFromAgent(SID, v.id, spec('Postgres'), undefined, 1);
    if ('conflict' in updated) throw new Error('unexpected conflict');
    // The same spec as a client re-parse would send it: keys reordered, an absent optional as undefined.
    const reordered = {
      groups: [],
      edges: [{ kind: 'data', to: 'db', from: 'gw', id: 'gw->db', label: undefined }],
      nodes: [{ kind: 'service', label: 'Gateway', id: 'gw' }, { detail: undefined, kind: 'store', id: 'db', label: 'Postgres' }],
      direction: 'LR',
    } as unknown as DiagramSpec;
    const moved = await ctx.store.updateFromOwner(SID, v.id, reordered, { db: { x: 5, y: 6 } }, updated.revision);
    expect(moved).toMatchObject({ revision: 2, origin: 'agent', positions: { db: { x: 5, y: 6 } } });
    expect((moved as Visual).previous).toEqual(spec());
    expect((moved as Visual).spec).toEqual(spec('Postgres'));
    // A real difference still counts: array order matters, and so does any value.
    const swapped = { ...spec('Postgres'), nodes: [...spec('Postgres').nodes].reverse() };
    expect(await ctx.store.updateFromOwner(SID, v.id, swapped, { db: { x: 7, y: 8 } }, 2)).toMatchObject({ revision: 3, origin: 'owner' });
  });

  it('a positions-only owner PUT is not an edit: revision, origin and previous stay', async () => {
    const v = await seed();
    const updated = await ctx.store.updateFromAgent(SID, v.id, spec('Postgres'), undefined, 1);
    if ('conflict' in updated) throw new Error('unexpected conflict');
    const moved = await ctx.store.updateFromOwner(SID, v.id, spec('Postgres'), { db: { x: 5, y: 6 } }, updated.revision);
    expect(moved).toMatchObject({ revision: 2, origin: 'agent', previous: v.spec, positions: { db: { x: 5, y: 6 } } });
    // A later real edit still bumps the revision.
    const edited = await ctx.store.updateFromOwner(SID, v.id, spec('Mongo'), undefined, 2);
    expect(edited).toMatchObject({ revision: 3, origin: 'owner', positions: { db: { x: 5, y: 6 } } });
  });

  it('owner edit bumps revision, keeps previous, prunes positions of removed nodes', async () => {
    const v = await seed();
    const a = await ctx.store.updateFromOwner(SID, v.id, spec('Postgres'), { gw: { x: 1, y: 2 }, db: { x: 3, y: 4 } }, 1);
    expect(a).toMatchObject({ revision: 2, origin: 'owner', previous: v.spec });
    const smaller = { ...spec(), nodes: [spec().nodes[0]!], edges: [] };
    const b = (await ctx.store.updateFromOwner(SID, v.id, smaller, undefined, 2)) as Visual;
    expect(b.positions).toEqual({ gw: { x: 1, y: 2 } });
  });

  it('agent update conflicts with newer owner edits and with unsent edits when no base given', async () => {
    const v = await seed();
    await ctx.store.updateFromOwner(SID, v.id, spec('Postgres'), undefined, 1);
    const stale = await ctx.store.updateFromAgent(SID, v.id, spec('X'), undefined, 1);
    expect('conflict' in stale && stale.conflict.revision).toBe(2);
    const noBase = await ctx.store.updateFromAgent(SID, v.id, spec('X'));
    expect('conflict' in noBase).toBe(true);
    const rebased = await ctx.store.updateFromAgent(SID, v.id, spec('Y'), 'New', 2);
    expect(rebased).toMatchObject({ revision: 3, origin: 'agent', title: 'New' });
  });

  it('owner write over a newer agent revision conflicts', async () => {
    const v = await seed();
    await ctx.store.updateFromAgent(SID, v.id, spec('Z'));
    expect('conflict' in (await ctx.store.updateFromOwner(SID, v.id, spec(), undefined, 1))).toBe(true);
  });

  it('markSent sets agentSpec without bumping revision', async () => {
    const v = await seed();
    await ctx.store.updateFromOwner(SID, v.id, spec('Postgres'), undefined, 1);
    const sent = await ctx.store.markSent(SID, v.id);
    expect(sent.agentSpec).toEqual(sent.spec);
    expect(sent.revision).toBe(2);
  });

  it('caps at 40 visuals', async () => {
    ctx = tempStore();
    for (let i = 0; i < 40; i += 1) await ctx.store.createFromAgent(SID, 'diagram', `d${i}`, spec());
    await expect(ctx.store.createFromAgent(SID, 'diagram', 'one more', spec())).rejects.toThrow(CanvasError);
  });

  it('serialises concurrent creates', async () => {
    ctx = tempStore();
    await Promise.all(Array.from({ length: 10 }, (_, i) => ctx.store.createFromAgent(SID, 'diagram', `d${i}`, spec())));
    expect(await ctx.store.list(SID)).toHaveLength(10);
    const onDisk = JSON.parse(readFileSync(join(ctx.home, 'sessions', SID, 'visuals.json'), 'utf8'));
    expect(onDisk).toHaveLength(10);
  });

  it('remove returns the remaining visuals', async () => {
    const v = await seed();
    const other = await ctx.store.createFromAgent(SID, 'diagram', 'B', spec());
    expect((await ctx.store.remove(SID, v.id)).map((x) => x.id)).toEqual([other.id]);
    await expect(ctx.store.remove(SID, v.id)).rejects.toThrow(CanvasError);
  });

  it('loads valid visuals and reports an invalid one as unreadable, keeping it on disk', async () => {
    const v = await seed();
    const path = join(ctx.home, 'sessions', SID, 'visuals.json');
    const bad = { id: 'v_bad000', kind: 'diagram', title: 'broken' };
    writeFileSync(path, JSON.stringify([v, bad]));
    const fresh = new CanvasStore(ctx.home);
    const all = await fresh.listAll(SID);
    expect(all.visuals.map((x) => x.id)).toEqual([v.id]);
    expect(all.unreadable).toEqual([{ id: 'v_bad000', raw: JSON.stringify(bad) }]);
    await fresh.createFromAgent(SID, 'diagram', 'again', spec());
    expect(JSON.parse(readFileSync(path, 'utf8'))).toContainEqual(bad);
  });

  it('rejects a malformed session id', async () => {
    ctx = tempStore();
    mkdirSync(ctx.home, { recursive: true });
    await expect(ctx.store.list('../x')).rejects.toThrow(/invalid session id/);
  });
});

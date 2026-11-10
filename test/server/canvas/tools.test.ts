import { afterEach, describe, expect, it } from 'vitest';
import { canvasTools, type CanvasToolDef } from '../../../server/canvas/tools';
import type { DiagramSpec, Visual } from '../../../shared/schema';
import { DIAGRAM, SID, tempStore } from './helpers';

let ctx: ReturnType<typeof tempStore>;
afterEach(() => ctx?.cleanup());

function setup(): { tool(name: string): CanvasToolDef; events: unknown[] } {
  ctx = tempStore();
  const tools = canvasTools(ctx.store, () => SID);
  const events: unknown[] = [];
  ctx.store.on('changed', (e) => events.push(e));
  return { tool: (n) => tools.find((t) => t.name === n)!, events };
}

describe('canvas tools', () => {
  it('exposes the seven tools and describes every field', () => {
    setup();
    const tools = canvasTools(ctx.store, () => SID);
    expect(tools.map((t) => t.name)).toEqual([
      'draw_diagram', 'draw_plan', 'draw_options', 'draw_sequence', 'draw_table', 'update_visual', 'read_canvas',
    ]);
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(100);
      for (const [k, schema] of Object.entries(t.shape)) expect((schema as unknown as { description?: string }).description, `${t.name}.${k}`).toBeTruthy();
    }
  });

  it('draw_diagram stores revision 1 and emits changed', async () => {
    const { tool, events } = setup();
    const r = await tool('draw_diagram').handler(DIAGRAM);
    expect(r.isError).toBeUndefined();
    const json = JSON.parse(r.text.split('\n')[0]!);
    expect(json).toMatchObject({ revision: 1 });
    expect(r.text).toContain('their actions arrive as messages starting [canvas].');
    expect(events).toHaveLength(1);
    expect((await ctx.store.get(SID, json.id))?.origin).toBe('agent');
  });

  it('names the missing node when an edge points nowhere', async () => {
    const { tool } = setup();
    const r = await tool('draw_diagram').handler({ ...DIAGRAM, edges: [{ from: 'gw', to: 'ghost' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('ghost');
    expect(await ctx.store.list(SID)).toHaveLength(0);
  });

  it('update_visual with stale baseRevision returns the owner version and changes nothing', async () => {
    const { tool } = setup();
    const { id } = JSON.parse((await tool('draw_diagram').handler(DIAGRAM)).text.split('\n')[0]!);
    const v = (await ctx.store.get(SID, id)) as Visual;
    const ownerSpec = { ...v.spec, nodes: [(v.spec as DiagramSpec).nodes[0], { id: 'db', label: 'Postgres', kind: 'store' }] } as never;
    await ctx.store.updateFromOwner(SID, id, ownerSpec, undefined, 1);
    const r = await tool('update_visual').handler({ id, baseRevision: 1, spec: { nodes: DIAGRAM.nodes, edges: [] } });
    expect(r.isError).toBe(true);
    expect(r.text.startsWith('The user has edited this visual since revision 1.')).toBe(true);
    expect(r.text).toContain('Postgres');
    expect((await ctx.store.get(SID, id))?.spec).toEqual(ownerSpec);
  });

  it('update_visual validates against the stored kind and bumps the revision', async () => {
    const { tool } = setup();
    const { id } = JSON.parse((await tool('draw_diagram').handler(DIAGRAM)).text.split('\n')[0]!);
    const badSpec = await tool('update_visual').handler({ id, spec: { phases: [] } });
    expect(badSpec.isError).toBe(true);
    const good = await tool('update_visual').handler({ id, baseRevision: 1, title: 'Renamed', spec: { nodes: DIAGRAM.nodes, edges: [] } });
    expect(JSON.parse(good.text.split('\n')[0]!)).toEqual({ id, revision: 2 });
    expect((await tool('update_visual').handler({ id: 'v_nope', spec: {} })).isError).toBe(true);
  });

  it('refuses the 41st visual with guidance', async () => {
    const { tool } = setup();
    for (let i = 0; i < 40; i += 1) await tool('draw_diagram').handler(DIAGRAM);
    const r = await tool('draw_diagram').handler(DIAGRAM);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/update_visual/);
    expect(r.text).toMatch(/remove/);
  });

  it('read_canvas indexes, reads one, and truncates by budget', async () => {
    const { tool } = setup();
    expect(await tool('read_canvas').handler({})).toEqual({ text: 'The canvas is empty.' });
    const big = {
      title: 'Big',
      columns: [{ id: 'c', label: 'C' }],
      rows: Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, cells: { c: 'y'.repeat(390) } })),
    };
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) ids.push(JSON.parse((await tool('draw_table').handler(big)).text.split('\n')[0]!).id);
    const all = JSON.parse((await tool('read_canvas').handler({})).text) as Array<Record<string, unknown>>;
    expect(all).toHaveLength(3);
    expect(all[0]).toHaveProperty('spec');
    expect(all[2]).not.toHaveProperty('spec');
    expect(String(all[2]!.note)).toContain(ids[2]);
    const one = JSON.parse((await tool('read_canvas').handler({ id: ids[2] })).text);
    expect(one.spec.rows).toHaveLength(40);
    expect((await tool('read_canvas').handler({ id: 'zzz' })).isError).toBe(true);
  });
});

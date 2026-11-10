import { describe, expect, it } from 'vitest';
import { changedIds, diffSpec } from '@shared/canvas-diff';
import type { DiagramSpec, NodeKind, OptionsSpec, PlanSpec, SequenceSpec, TableSpec } from '@shared/schema';

const dn = (id: string, label: string, extra: object = {}) => ({ id, label, kind: 'service' as NodeKind, ...extra });
const diagram = (nodes: ReturnType<typeof dn>[], edges: DiagramSpec['edges'] = []): DiagramSpec =>
  ({ direction: 'LR', nodes, edges, groups: [] });
const edge = (from: string, to: string, extra: object = {}) => ({ id: `${from}->${to}`, from, to, kind: 'data' as const, ...extra });

describe('diagram diff', () => {
  const base = diagram([dn('gw', 'Gateway'), dn('db', 'DB'), dn('cache', 'Cache')], [edge('gw', 'db')]);
  it('renamed / added / removed node', () => {
    expect(diffSpec('diagram', base, diagram([dn('gw', 'Gateway'), dn('db', 'Postgres'), dn('cache', 'Cache')], [edge('gw', 'db')])))
      .toEqual(['renamed node "DB" to "Postgres"']);
    expect(diffSpec('diagram', base, { ...base, nodes: [...base.nodes, dn('rl', 'Rate limiter')] }))
      .toEqual(['added node "Rate limiter"']);
    expect(diffSpec('diagram', base, { ...base, nodes: base.nodes.filter((n) => n.id !== 'cache') }))
      .toEqual(['removed node "Cache"']);
  });
  it('changed node kind / detail / group', () => {
    const nodes = (extra: object) => base.nodes.map((n) => (n.id === 'db' ? { ...n, ...extra } : n));
    expect(diffSpec('diagram', base, { ...base, nodes: nodes({ kind: 'store' }) })).toEqual(['changed node "DB" (kind)']);
    expect(diffSpec('diagram', base, { ...base, nodes: nodes({ detail: 'x' }) })).toEqual(['changed node "DB" (detail)']);
    const grouped = { ...base, groups: [{ id: 'g', label: 'G' }] };
    expect(diffSpec('diagram', grouped, { ...grouped, nodes: nodes({ group: 'g' }) })).toEqual(['changed node "DB" (group)']);
  });
  it('edges are named by endpoint labels', () => {
    const withRl = [...base.nodes, dn('rl', 'Rate limiter')];
    expect(diffSpec('diagram', base, diagram(withRl, [edge('gw', 'db'), edge('gw', 'rl', { label: 'check' })])))
      .toEqual(['added node "Rate limiter"', 'added edge "Gateway" → "Rate limiter" (label "check")']);
    expect(diffSpec('diagram', base, diagram(base.nodes, [edge('gw', 'db'), edge('gw', 'cache')])))
      .toEqual(['added edge "Gateway" → "Cache"']);
    expect(diffSpec('diagram', base, diagram(base.nodes, []))).toEqual(['removed edge "Gateway" → "DB"']);
    expect(diffSpec('diagram', base, diagram(base.nodes, [edge('gw', 'db', { label: 'writes' })])))
      .toEqual(['relabelled edge "Gateway" → "DB" to "writes"']);
  });
  it('identical specs give no sentences', () => {
    expect(diffSpec('diagram', base, structuredClone(base))).toEqual([]);
  });
  it('a rename plus an added edge: nodes before edges; changedIds agrees', () => {
    const after = diagram(
      [dn('gw', 'Gateway'), dn('db', 'Postgres'), dn('cache', 'Cache')],
      [edge('gw', 'db'), edge('gw', 'cache')],
    );
    expect(diffSpec('diagram', base, after)).toEqual(['renamed node "DB" to "Postgres"', 'added edge "Gateway" → "Cache"']);
    expect(changedIds('diagram', base, after)).toEqual({ added: ['gw->cache'], changed: ['db'], removed: [] });
  });
  it('falls back for other differences', () => {
    expect(diffSpec('diagram', base, { ...base, direction: 'TB' })).toEqual(['changed direction "TB"']);
  });
});

describe('plan diff', () => {
  const step = (id: string, title: string, status: PlanSpec['phases'][number]['steps'][number]['status'] = 'todo') => ({ id, title, status });
  const plan = (...steps: ReturnType<typeof step>[]): PlanSpec => ({ phases: [{ id: 'p', title: 'Build', steps }] });
  const base = plan(step('a', 'Write migration'), step('b', 'Deploy'), step('c', 'Verify'));
  it('mark, add, remove, rename', () => {
    expect(diffSpec('plan', base, plan(step('a', 'Write migration', 'skipped'), step('b', 'Deploy'), step('c', 'Verify'))))
      .toEqual(['marked step "Write migration" as skipped']);
    expect(diffSpec('plan', base, plan(...base.phases[0]!.steps, step('d', 'Announce'))))
      .toEqual(['added step "Announce"']);
    expect(diffSpec('plan', base, plan(step('a', 'Write migration'), step('c', 'Verify'))))
      .toEqual(['removed step "Deploy"']);
    expect(diffSpec('plan', base, plan(step('a', 'Write migration'), step('b', 'Ship'), step('c', 'Verify'))))
      .toEqual(['renamed step "Deploy" to "Ship"']);
  });
  it('moved before another step, or to the end of a phase', () => {
    expect(diffSpec('plan', base, plan(step('a', 'Write migration'), step('c', 'Verify'), step('b', 'Deploy'))))
      .toEqual(['moved step "Deploy" to the end of "Build"']);
    expect(diffSpec('plan', base, plan(step('b', 'Deploy'), step('c', 'Verify'), step('a', 'Write migration'))))
      .toEqual(['moved step "Write migration" to the end of "Build"']);
  });
});

describe('options, sequence, table diff', () => {
  it('options', () => {
    const o = (id: string, title: string) => ({ id, title, summary: 's', pros: [], cons: [] });
    const base: OptionsSpec = { question: 'q', options: [o('a', 'Queue'), o('b', 'Cron')] };
    expect(diffSpec('options', base, { ...base, options: [...base.options, o('c', 'Webhook')] })).toEqual(['added option "Webhook"']);
    expect(diffSpec('options', base, { ...base, options: [o('a', 'Queue')] })).toEqual(['removed option "Cron"']);
  });
  it('sequence participants', () => {
    const base: SequenceSpec = { participants: [{ id: 'a', label: 'Client' }], steps: [] };
    const more: SequenceSpec = { ...base, participants: [...base.participants, { id: 'b', label: 'API' }] };
    expect(diffSpec('sequence', base, more)).toEqual(['added participant "API"']);
    expect(diffSpec('sequence', more, base)).toEqual(['removed participant "API"']);
  });
  it('table rows by first cell', () => {
    const t = (rows: TableSpec['rows']): TableSpec => ({ columns: [{ id: 'n', label: 'Name' }, { id: 'v', label: 'Val' }], rows });
    const base = t([{ id: 'r1', cells: { n: 'alpha', v: '1' } }, { id: 'r2', cells: { n: 'beta', v: '2' } }]);
    expect(diffSpec('table', base, t([...base.rows, { id: 'r3', cells: { n: 'gamma', v: '3' } }]))).toEqual(['added row "gamma"']);
    expect(diffSpec('table', base, t([base.rows[0]!]))).toEqual(['removed row "beta"']);
    expect(diffSpec('table', base, t([base.rows[0]!, { id: 'r2', cells: { n: 'beta', v: '9' } }]))).toEqual(['changed row "beta"']);
  });
});

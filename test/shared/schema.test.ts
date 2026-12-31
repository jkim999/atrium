import { describe, expect, it } from 'vitest';
import {
  CanvasFeedbackBodySchema, ClientMessageSchema, CreateSessionBodySchema, DiagramSpecSchema,
  OptionsSpecSchema, PatchSessionBodySchema, PlanSpecSchema, PutVisualBodySchema, SendMessageBodySchema,
  SequenceSpecSchema, ServerEventSchema, SessionEntrySchema, TableSpecSchema, VisualSchema, specSchemaFor,
} from '@shared/schema';

const node = (i: number) => ({ id: `n${i}`, label: `Node ${i}`, kind: 'service' as const });
const diagram = (n: number) => ({ nodes: Array.from({ length: n }, (_, i) => node(i)), edges: [] });

const mark = (i: number) => ({ uuid: `u${i}`, index: i, outcome: 'done' as const, seen: true, kind: 'prompt' as const });
const entry = (tail: number) => ({
  id: 'a', title: 't', cwd: '/x', project: 'x', createdAt: 1, updatedAt: 2, sortAt: 2, origin: 'atrium' as const,
  live: 'none' as const, attention: 'quiet' as const, standing: 's', standingSource: 'label' as const,
  stationCount: tail, unseenStations: 0, tail: Array.from({ length: tail }, (_, i) => mark(i)),
  pinned: false, archived: false,
});

const visualBase = { id: 'v', sessionId: 's', title: 'T', revision: 1, origin: 'agent' as const, createdAt: 1, updatedAt: 1 };

describe('diagram spec', () => {
  it('caps nodes at 60', () => {
    expect(DiagramSpecSchema.safeParse(diagram(61)).success).toBe(false);
    expect(DiagramSpecSchema.safeParse(diagram(60)).success).toBe(true);
  });
  it('defaults edge id and kind, direction and groups', () => {
    const r = DiagramSpecSchema.parse({ nodes: [node(1), node(2)].map((n, i) => ({ ...n, id: i ? 'b' : 'a' })), edges: [{ from: 'a', to: 'b' }] });
    expect(r.edges[0]?.id).toBe('a->b');
    expect(r.edges[0]?.kind).toBe('data');
    expect(r.direction).toBe('LR');
    expect(r.groups).toEqual([]);
  });
  it('rejects a 401 character label', () => {
    const d = { nodes: [{ id: 'a', label: 'x'.repeat(401), kind: 'service' }], edges: [] };
    expect(DiagramSpecSchema.safeParse(d).success).toBe(false);
  });
  it('rejects an edge naming no node, with the id in the message', () => {
    const r = DiagramSpecSchema.safeParse({ nodes: [{ id: 'a', label: 'A', kind: 'service' }], edges: [{ from: 'a', to: 'ghost' }] });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('ghost');
  });
  it('rejects duplicate ids, empty ids and over-long ids', () => {
    expect(DiagramSpecSchema.safeParse({ nodes: [node(1), node(1)], edges: [] }).success).toBe(false);
    expect(DiagramSpecSchema.safeParse({ nodes: [{ ...node(1), id: '' }], edges: [] }).success).toBe(false);
    expect(DiagramSpecSchema.safeParse({ nodes: [{ ...node(1), id: 'x'.repeat(65) }], edges: [] }).success).toBe(false);
  });
  it('caps edges at 120', () => {
    const edges = Array.from({ length: 121 }, (_, i) => ({ id: `e${i}`, from: 'n0', to: 'n1' }));
    expect(DiagramSpecSchema.safeParse({ ...diagram(2), edges }).success).toBe(false);
  });
});

describe('other specs', () => {
  const opt = (i: number) => ({ id: `o${i}`, title: 'T', summary: 's', pros: [], cons: [] });
  it('caps options at 8', () => {
    const mk = (n: number) => ({ question: 'q', options: Array.from({ length: n }, (_, i) => opt(i)) });
    expect(OptionsSpecSchema.safeParse(mk(8)).success).toBe(true);
    expect(OptionsSpecSchema.safeParse(mk(9)).success).toBe(false);
  });
  it('rejects a chosen id that is not an option', () => {
    expect(OptionsSpecSchema.safeParse({ question: 'q', chosen: 'zz', options: [opt(1)] }).success).toBe(false);
  });
  it('caps table cells at 200', () => {
    const columns = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, label: `C${i}` }));
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, cells: {} }));
    expect(TableSpecSchema.safeParse({ columns: columns(10), rows: rows(20) }).success).toBe(true);
    expect(TableSpecSchema.safeParse({ columns: columns(10), rows: rows(21) }).success).toBe(false);
  });
  it('caps plan steps at 60 and sequence steps at 40', () => {
    const steps = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: 't', status: 'todo' as const }));
    expect(PlanSpecSchema.safeParse({ phases: [{ id: 'p', title: 'P', steps: steps(60) }] }).success).toBe(true);
    expect(PlanSpecSchema.safeParse({ phases: [{ id: 'p', title: 'P', steps: steps(61) }] }).success).toBe(false);
    const seq = (n: number) => ({
      participants: [{ id: 'a', label: 'A' }],
      steps: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, from: 'a', to: 'a', label: 'x', kind: 'sync' as const })),
    });
    expect(SequenceSpecSchema.safeParse(seq(40)).success).toBe(true);
    expect(SequenceSpecSchema.safeParse(seq(41)).success).toBe(false);
  });
  it('caps titles at 80 characters', () => {
    expect(PlanSpecSchema.safeParse({ phases: [{ id: 'p', title: 'x'.repeat(81), steps: [] }] }).success).toBe(false);
  });
  it('specSchemaFor picks the schema for a kind', () => {
    expect(specSchemaFor('plan').safeParse({ phases: [] }).success).toBe(true);
    expect(specSchemaFor('diagram').safeParse({ phases: [] }).success).toBe(false);
  });
});

describe('Visual', () => {
  const plan = { phases: [] };
  it('accepts a matching kind and spec', () => {
    expect(VisualSchema.safeParse({ ...visualBase, kind: 'plan', spec: plan, agentSpec: plan }).success).toBe(true);
  });
  it('rejects a diagram carrying a plan spec', () => {
    expect(VisualSchema.safeParse({ ...visualBase, kind: 'diagram', spec: plan, agentSpec: plan }).success).toBe(false);
  });
  it('validates previous with the same schema', () => {
    const bad = { ...visualBase, kind: 'plan', spec: plan, agentSpec: plan, previous: { nodes: [] } };
    expect(VisualSchema.safeParse(bad).success).toBe(false);
  });
});

describe('session, protocol and bodies', () => {
  it('limits tail to 12', () => {
    expect(SessionEntrySchema.safeParse(entry(12)).success).toBe(true);
    expect(SessionEntrySchema.safeParse(entry(13)).success).toBe(false);
  });
  it('discriminates server events and client messages on type', () => {
    expect(ServerEventSchema.safeParse({ type: 'summary.failed', sessionId: 's', message: 'm' }).success).toBe(true);
    expect(ServerEventSchema.safeParse({ type: 'nope' }).success).toBe(false);
    expect(ClientMessageSchema.safeParse({ type: 'subscribe', sessionId: 's' }).success).toBe(true);
    expect(ClientMessageSchema.safeParse({ type: 'subscribe' }).success).toBe(false);
  });
  it('validates request bodies', () => {
    expect(CreateSessionBodySchema.safeParse({ cwd: '/x', prompt: '' }).success).toBe(false);
    expect(CreateSessionBodySchema.safeParse({ cwd: '/x', prompt: 'hi', permissionMode: 'plan' }).success).toBe(true);
    expect(CreateSessionBodySchema.safeParse({ cwd: '/x', prompt: 'hi', permissionMode: 'auto' }).success).toBe(true);
    expect(CreateSessionBodySchema.safeParse({ cwd: '/x', prompt: 'hi', permissionMode: 'bypassPermissions' }).success).toBe(false);
    expect(SendMessageBodySchema.safeParse({ text: 'x'.repeat(100001) }).success).toBe(false);
    expect(PatchSessionBodySchema.safeParse({ title: '' }).success).toBe(false);
    expect(PutVisualBodySchema.safeParse({ spec: {}, baseRevision: 1 }).success).toBe(true);
    expect(CanvasFeedbackBodySchema.safeParse({ visualId: 'v', action: { type: 'send_edits' } }).success).toBe(true);
    expect(CanvasFeedbackBodySchema.safeParse({ visualId: 'v', action: { type: 'bogus' } }).success).toBe(false);
  });
});

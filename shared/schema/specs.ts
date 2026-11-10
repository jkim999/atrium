import { z } from 'zod';
import {
  MAX_EDGES, MAX_NODES, MAX_OPTIONS, MAX_PLAN_STEPS, MAX_SEQUENCE_STEPS, MAX_TABLE_CELLS,
  checkUnique, specId, str, title,
} from './limits';

export const NodeKindSchema = z.enum([
  'service', 'store', 'queue', 'client', 'external', 'actor', 'file', 'function', 'note',
]);
export type NodeKind = z.infer<typeof NodeKindSchema>;

export const EdgeKindSchema = z.enum(['data', 'call', 'depends', 'event']);
export type EdgeKind = z.infer<typeof EdgeKindSchema>;

const NodeSchema = z.object({
  id: specId, label: str, kind: NodeKindSchema, detail: str.optional(), group: specId.optional(),
});

const EdgeSchema = z
  .object({
    id: specId.optional(), from: specId, to: specId, label: str.optional(), kind: EdgeKindSchema.default('data'),
  })
  .transform((e) => ({ ...e, id: e.id ?? `${e.from}->${e.to}` }));

const GroupSchema = z.object({ id: specId, label: str });

export const DiagramSpecSchema = z
  .object({
    direction: z.enum(['LR', 'TB']).default('LR'),
    nodes: z.array(NodeSchema).max(MAX_NODES),
    edges: z.array(EdgeSchema).max(MAX_EDGES),
    groups: z.array(GroupSchema).default([]),
  })
  .superRefine((d, ctx) => {
    checkUnique(ctx, 'node', d.nodes.map((n) => n.id), ['nodes']);
    checkUnique(ctx, 'edge', d.edges.map((e) => e.id), ['edges']);
    checkUnique(ctx, 'group', d.groups.map((g) => g.id), ['groups']);
    const nodeIds = new Set(d.nodes.map((n) => n.id));
    const groupIds = new Set(d.groups.map((g) => g.id));
    d.edges.forEach((e, i) => {
      if (!nodeIds.has(e.from)) {
        ctx.addIssue({ code: 'custom', message: `edge "${e.id}" has from "${e.from}", which names no node`, path: ['edges', i, 'from'] });
      }
      if (!nodeIds.has(e.to)) {
        ctx.addIssue({ code: 'custom', message: `edge "${e.id}" has to "${e.to}", which names no node`, path: ['edges', i, 'to'] });
      }
    });
    d.nodes.forEach((n, i) => {
      if (n.group !== undefined && !groupIds.has(n.group)) {
        ctx.addIssue({ code: 'custom', message: `node "${n.id}" names unknown group "${n.group}"`, path: ['nodes', i, 'group'] });
      }
    });
  });
export type DiagramSpec = z.infer<typeof DiagramSpecSchema>;

export const PlanStepStatusSchema = z.enum(['todo', 'doing', 'done', 'blocked', 'skipped']);

export const PlanSpecSchema = z
  .object({
    phases: z.array(
      z.object({
        id: specId, title,
        steps: z.array(z.object({
          id: specId, title, detail: str.optional(), status: PlanStepStatusSchema,
        })),
      }),
    ),
  })
  .superRefine((p, ctx) => {
    const steps = p.phases.flatMap((ph) => ph.steps);
    if (steps.length > MAX_PLAN_STEPS) {
      ctx.addIssue({ code: 'custom', message: `plan has ${steps.length} steps; the limit is ${MAX_PLAN_STEPS}`, path: ['phases'] });
    }
    checkUnique(ctx, 'phase', p.phases.map((ph) => ph.id), ['phases']);
    checkUnique(ctx, 'step', steps.map((s) => s.id), ['phases']);
  });
export type PlanSpec = z.infer<typeof PlanSpecSchema>;

export const OptionsSpecSchema = z
  .object({
    question: str,
    chosen: specId.optional(),
    options: z
      .array(z.object({
        id: specId, title, summary: str,
        pros: z.array(str).max(MAX_OPTIONS), cons: z.array(str).max(MAX_OPTIONS),
        recommended: z.boolean().optional(),
      }))
      .max(MAX_OPTIONS),
  })
  .superRefine((o, ctx) => {
    checkUnique(ctx, 'option', o.options.map((x) => x.id), ['options']);
    if (o.chosen !== undefined && !o.options.some((x) => x.id === o.chosen)) {
      ctx.addIssue({ code: 'custom', message: `chosen "${o.chosen}" names no option`, path: ['chosen'] });
    }
  });
export type OptionsSpec = z.infer<typeof OptionsSpecSchema>;

export const SequenceSpecSchema = z
  .object({
    participants: z.array(z.object({ id: specId, label: str })),
    steps: z
      .array(z.object({
        id: specId, from: specId, to: specId, label: str,
        kind: z.enum(['sync', 'async', 'reply']), note: str.optional(),
      }))
      .max(MAX_SEQUENCE_STEPS),
  })
  .superRefine((s, ctx) => {
    checkUnique(ctx, 'participant', s.participants.map((p) => p.id), ['participants']);
    checkUnique(ctx, 'step', s.steps.map((x) => x.id), ['steps']);
    const ids = new Set(s.participants.map((p) => p.id));
    s.steps.forEach((st, i) => {
      for (const end of ['from', 'to'] as const) {
        if (!ids.has(st[end])) {
          ctx.addIssue({ code: 'custom', message: `step "${st.id}" has ${end} "${st[end]}", which names no participant`, path: ['steps', i, end] });
        }
      }
    });
  });
export type SequenceSpec = z.infer<typeof SequenceSpecSchema>;

export const TableSpecSchema = z
  .object({
    columns: z.array(z.object({ id: specId, label: str })),
    rows: z.array(z.object({ id: specId, cells: z.record(z.string(), str) })),
  })
  .superRefine((t, ctx) => {
    checkUnique(ctx, 'column', t.columns.map((c) => c.id), ['columns']);
    checkUnique(ctx, 'row', t.rows.map((r) => r.id), ['rows']);
    const cells = t.columns.length * t.rows.length;
    if (cells > MAX_TABLE_CELLS) {
      ctx.addIssue({ code: 'custom', message: `table has ${cells} cells; the limit is ${MAX_TABLE_CELLS}`, path: ['rows'] });
    }
    const colIds = new Set(t.columns.map((c) => c.id));
    t.rows.forEach((r, i) => {
      for (const key of Object.keys(r.cells)) {
        if (!colIds.has(key)) {
          ctx.addIssue({ code: 'custom', message: `row "${r.id}" has a cell for unknown column "${key}"`, path: ['rows', i, 'cells'] });
        }
      }
    });
  });
export type TableSpec = z.infer<typeof TableSpecSchema>;

export const VisualKindSchema = z.enum(['diagram', 'plan', 'options', 'sequence', 'table']);
export type VisualKind = z.infer<typeof VisualKindSchema>;

export type VisualSpec = DiagramSpec | PlanSpec | OptionsSpec | SequenceSpec | TableSpec;

export function specSchemaFor(kind: VisualKind): z.ZodType {
  switch (kind) {
    case 'diagram': return DiagramSpecSchema;
    case 'plan': return PlanSpecSchema;
    case 'options': return OptionsSpecSchema;
    case 'sequence': return SequenceSpecSchema;
    case 'table': return TableSpecSchema;
  }
}

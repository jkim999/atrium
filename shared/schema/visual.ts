import { z } from 'zod';
import { specId, str, title } from './limits';
import {
  DiagramSpecSchema, OptionsSpecSchema, PlanSpecSchema, SequenceSpecSchema, TableSpecSchema,
} from './specs';

export * from './specs';

export const PositionsSchema = z.record(z.string(), z.object({ x: z.number(), y: z.number() }));
export type Positions = z.infer<typeof PositionsSchema>;

const base = {
  id: z.string(),
  sessionId: z.string(),
  title,
  revision: z.number(),
  origin: z.enum(['agent', 'owner']),
  positions: PositionsSchema.optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
};

function variant<K extends string, S extends z.ZodType>(kind: K, spec: S) {
  return z.object({
    ...base,
    kind: z.literal(kind),
    spec,
    previous: spec.optional(),
    agentSpec: spec,
  });
}

export const VisualSchema = z.discriminatedUnion('kind', [
  variant('diagram', DiagramSpecSchema),
  variant('plan', PlanSpecSchema),
  variant('options', OptionsSpecSchema),
  variant('sequence', SequenceSpecSchema),
  variant('table', TableSpecSchema),
]);
export type Visual = z.infer<typeof VisualSchema>;

export const CanvasTargetSchema = z.object({
  kind: z.enum(['node', 'edge', 'step', 'option', 'row', 'visual']),
  id: specId.optional(),
});
export type CanvasTarget = z.infer<typeof CanvasTargetSchema>;

export const CanvasActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ask'), target: CanvasTargetSchema, text: z.string().min(1).max(4000) }),
  z.object({ type: z.literal('choose'), optionId: specId, note: str.optional() }),
  z.object({ type: z.literal('approve_plan'), note: str.optional() }),
  z.object({ type: z.literal('send_edits') }),
]);
export type CanvasAction = z.infer<typeof CanvasActionSchema>;

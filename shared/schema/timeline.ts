import { z } from 'zod';
import { StationKindSchema } from './session';

const base = { id: z.string(), stationUuid: z.string(), at: z.number() };

export const TimelineItemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user'), ...base,
    text: z.string(), kind: StationKindSchema, pending: z.boolean().optional(),
  }),
  z.object({ type: z.literal('assistant_text'), ...base, text: z.string(), streaming: z.boolean().optional() }),
  z.object({ type: z.literal('thinking'), ...base, text: z.string() }),
  z.object({
    type: z.literal('tool'), ...base,
    name: z.string(), summary: z.string(), input: z.unknown(),
    result: z.string().optional(), resultTruncated: z.boolean().optional(),
    status: z.enum(['running', 'ok', 'error']), parentToolId: z.string().optional(),
  }),
  z.object({
    type: z.literal('notice'), id: z.string(), stationUuid: z.string().nullable(), at: z.number(),
    level: z.enum(['info', 'error']), text: z.string(),
  }),
]);
export type TimelineItem = z.infer<typeof TimelineItemSchema>;

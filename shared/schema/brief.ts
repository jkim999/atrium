import { z } from 'zod';
import { StationMarkSchema } from './session';

export const ActivitySchema = z.object({
  edits: z.number(),
  reads: z.number(),
  commands: z.number(),
  searches: z.number(),
  agents: z.number(),
  errors: z.number(),
});
export type Activity = z.infer<typeof ActivitySchema>;

export const StationSchema = StationMarkSchema.extend({
  at: z.number(),
  endedAt: z.number().optional(),
  prompt: z.string(),
  label: z.string(),
  activity: ActivitySchema,
  toolCalls: z.number(),
  files: z.array(z.string()),
  replyExcerpt: z.string(),
});
export type Station = z.infer<typeof StationSchema>;

export const SummarySchema = z.object({
  headline: z.string(),
  standing: z.string(),
  next: z.string(),
  decisions: z.array(z.string()),
  openQuestions: z.array(z.string()),
  stationLabels: z.record(z.string(), z.string()),
  /** What the session cannot go on without, in the owner's terms; absent or empty when nothing is. */
  needsYou: z.string().optional(),
  generatedAt: z.number(),
  coversThroughUuid: z.string(),
  model: z.string(),
});
export type Summary = z.infer<typeof SummarySchema>;

export const BriefSchema = z.object({
  sessionId: z.string(),
  goal: z.string(),
  stations: z.array(StationSchema),
  files: z.array(z.object({ path: z.string(), edits: z.number(), lastStation: z.number() })),
  tasks: z.array(z.object({ text: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) })),
  pending: z.object({ kind: z.enum(['permission', 'question']), text: z.string() }).nullable(),
  delta: z
    .object({ fromStation: z.number(), stations: z.number(), files: z.array(z.string()), errors: z.number() })
    .nullable(),
  recap: z.object({ text: z.string(), at: z.number() }).nullable(),
  summary: SummarySchema.nullable(),
  unreadableLines: z.number(),
});
export type Brief = z.infer<typeof BriefSchema>;

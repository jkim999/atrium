import { z } from 'zod';
import { EntryBuildSchema } from './build';
import { MAX_TAIL } from './limits';

export const AttentionSchema = z.enum(['needs_you', 'failed', 'working', 'ready', 'quiet']);
export type Attention = z.infer<typeof AttentionSchema>;

/** The groups the owner can put a session in. The others say what is happening and cannot be chosen. */
export const PlaceSchema = z.enum(['needs_you', 'ready', 'quiet']);
export type Place = z.infer<typeof PlaceSchema>;

export const OutcomeSchema = z.enum(['done', 'running', 'interrupted', 'error', 'waiting']);
export type Outcome = z.infer<typeof OutcomeSchema>;

export const StationKindSchema = z.enum(['prompt', 'command', 'canvas']);
export type StationKind = z.infer<typeof StationKindSchema>;

export const StationMarkSchema = z.object({
  uuid: z.string(),
  index: z.number(),
  outcome: OutcomeSchema,
  seen: z.boolean(),
  kind: StationKindSchema,
});
export type StationMark = z.infer<typeof StationMarkSchema>;

export const StandingSourceSchema = z.enum([
  'pending', 'error', 'activity', 'question', 'inferred', 'summary', 'recap', 'label', 'review',
]);
export type StandingSource = z.infer<typeof StandingSourceSchema>;

export const SessionEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  cwd: z.string(),
  project: z.string(),
  branch: z.string().optional(),
  model: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** Its place in its group, highest first: when the owner last spoke to it, or where they moved it since. */
  sortAt: z.number(),
  origin: z.enum(['atrium', 'terminal', 'programmatic']),
  live: z.enum(['atrium', 'external', 'none']),
  externalPid: z.number().optional(),
  alsoOpenPid: z.number().optional(),
  attention: AttentionSchema,
  standing: z.string(),
  standingSource: StandingSourceSchema,
  standingAt: z.number().optional(),
  stationCount: z.number(),
  unseenStations: z.number(),
  tail: z.array(StationMarkSchema).max(MAX_TAIL),
  /** The effort level of Claude's newest reply, as the transcript records it. */
  effort: z.string().optional(),
  running: z.object({
    startedAt: z.number(),
    toolCalls: z.number(),
    /** Tokens Claude has written this turn, by the transcript (a message still being written is not in it yet). */
    outputTokens: z.number().optional(),
    /** The tool call the transcript is waiting on. */
    tool: z.string().optional(),
  }).optional(),
  pinned: z.boolean(),
  archived: z.boolean(),
  /** Present while the session is in a build and builds are switched on. */
  build: EntryBuildSchema.optional(),
});
export type SessionEntry = z.infer<typeof SessionEntrySchema>;

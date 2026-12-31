import { z } from 'zod';
import { BriefSchema, SummarySchema } from './brief';
import { BuildViewSchema } from './build';
import { PlaceSchema, SessionEntrySchema } from './session';
import { TimelineItemSchema } from './timeline';
import { CanvasActionSchema, PositionsSchema, VisualSchema } from './visual';

export const PermissionModeSchema = z.enum(['auto', 'default', 'acceptEdits', 'plan']);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;
/** What a session runs in unless the owner picks otherwise; `'default'` is the SDK's name for manual approval. */
export const DEFAULT_PERMISSION_MODE: PermissionMode = 'auto';

export const PermissionRequestSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  at: z.number(),
  toolName: z.string(),
  kind: z.enum(['tool', 'question', 'plan']),
  title: z.string().optional(),
  description: z.string().optional(),
  inputSummary: z.string(),
  input: z.unknown(),
  allowAlways: z.boolean(),
  questions: z
    .array(z.object({
      question: z.string(),
      header: z.string().optional(),
      multiSelect: z.boolean(),
      options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
    }))
    .optional(),
});
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

export const PermissionDecisionSchema = z.object({
  decision: z.enum(['allow', 'always', 'deny']),
  note: z.string().optional(),
  answers: z.record(z.string(), z.string()).optional(),
});
export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>;

/**
 * What a turn Atrium is running is doing right now, ahead of the transcript. Sessions run in a
 * terminal have none: for those `SessionEntry.running` is all there is.
 */
export const TurnActivitySchema = z.object({
  /** When the turn began: for a queued message, when its turn came, not when it was sent. */
  startedAt: z.number(),
  thinking: z.boolean(),
  outputTokens: z.number(),
});
export type TurnActivity = z.infer<typeof TurnActivitySchema>;

export const ServerEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('sessions.changed'), entries: z.array(SessionEntrySchema), removed: z.array(z.string()) }),
  z.object({ type: z.literal('timeline.items'), sessionId: z.string(), items: z.array(TimelineItemSchema) }),
  z.object({ type: z.literal('timeline.delta'), sessionId: z.string(), itemId: z.string(), text: z.string() }),
  /** Null once the turn is over. */
  z.object({ type: z.literal('session.activity'), sessionId: z.string(), activity: TurnActivitySchema.nullable() }),
  z.object({ type: z.literal('brief.changed'), sessionId: z.string(), brief: BriefSchema }),
  z.object({ type: z.literal('visual.changed'), sessionId: z.string(), visual: VisualSchema }),
  z.object({ type: z.literal('visual.removed'), sessionId: z.string(), visualId: z.string() }),
  z.object({ type: z.literal('permission.requested'), request: PermissionRequestSchema }),
  z.object({
    type: z.literal('permission.resolved'), sessionId: z.string(), requestId: z.string(),
    outcome: z.enum(['allowed', 'denied', 'cancelled']),
  }),
  z.object({ type: z.literal('summary.ready'), sessionId: z.string(), summary: SummarySchema }),
  z.object({ type: z.literal('summary.failed'), sessionId: z.string(), message: z.string() }),
  z.object({ type: z.literal('build.changed'), build: BuildViewSchema }),
  z.object({ type: z.literal('build.removed'), buildId: z.string(), sessionIds: z.array(z.string()) }),
  z.object({ type: z.literal('review.activity'), buildId: z.string(), reviewId: z.string(), text: z.string(), elapsedMs: z.number() }),
]);
export type ServerEvent = z.infer<typeof ServerEventSchema>;

export const ClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), token: z.string() }),
  z.object({ type: z.literal('subscribe'), sessionId: z.string() }),
  z.object({ type: z.literal('unsubscribe'), sessionId: z.string() }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export const SessionDetailSchema = z.object({
  entry: SessionEntrySchema,
  brief: BriefSchema,
  visuals: z.array(VisualSchema),
  unreadableVisuals: z.array(z.object({ id: z.string(), raw: z.string() })),
  pendingPermissions: z.array(PermissionRequestSchema),
});
export type SessionDetail = z.infer<typeof SessionDetailSchema>;

// Request bodies
export const CreateSessionBodySchema = z.object({
  cwd: z.string().min(1),
  prompt: z.string().min(1).max(100000),
  model: z.string().optional(),
  permissionMode: PermissionModeSchema.optional(),
});
export type CreateSessionBody = z.infer<typeof CreateSessionBodySchema>;

export const SendMessageBodySchema = z.object({ text: z.string().min(1).max(100000) });
export type SendMessageBody = z.infer<typeof SendMessageBodySchema>;

/** A fork starts with its first message: Claude Code writes no transcript for a fork until then. */
export const ForkBodySchema = SendMessageBodySchema;
export type ForkBody = z.infer<typeof ForkBodySchema>;

export const SeenBodySchema = z.object({ stationUuid: z.string().nullable() });
export type SeenBody = z.infer<typeof SeenBodySchema>;

export const PatchSessionBodySchema = z.object({
  title: z.string().min(1).max(200).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  /** Move it to this group, until the owner next speaks to it or more work lands in it. */
  place: PlaceSchema.optional(),
  /** Move it within its group (see `sortAt` on the entry), until the owner next speaks to it. */
  sortAt: z.number().optional(),
});
export type PatchSessionBody = z.infer<typeof PatchSessionBodySchema>;

export const SettingsSchema = z.object({ autoSummary: z.boolean(), builds: z.boolean().default(true) });
export type Settings = z.infer<typeof SettingsSchema>;
export const PatchSettingsBodySchema = z.object({ autoSummary: z.boolean(), builds: z.boolean() }).partial().strict();
export type PatchSettingsBody = z.infer<typeof PatchSettingsBodySchema>;

export const PutVisualBodySchema = z.object({
  spec: z.unknown(),
  positions: PositionsSchema.optional(),
  baseRevision: z.number(),
});
export type PutVisualBody = z.infer<typeof PutVisualBodySchema>;

export const CanvasFeedbackBodySchema = z.object({ visualId: z.string(), action: CanvasActionSchema });
export type CanvasFeedbackBody = z.infer<typeof CanvasFeedbackBodySchema>;

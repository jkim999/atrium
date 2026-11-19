import { z } from 'zod';

/** A build's phases, in order. */
export const PHASES = ['explore', 'spec', 'plan', 'implement', 'review'] as const;
export const PhaseSchema = z.enum(PHASES);
export type Phase = z.infer<typeof PhaseSchema>;

export const PhaseStateSchema = z.enum(['ahead', 'active', 'done', 'skipped']);
export type PhaseState = z.infer<typeof PhaseStateSchema>;

export const PhaseStatesSchema = z.object({
  explore: PhaseStateSchema, spec: PhaseStateSchema, plan: PhaseStateSchema, implement: PhaseStateSchema, review: PhaseStateSchema,
});
export type PhaseStates = z.infer<typeof PhaseStatesSchema>;

export const SEVERITIES = ['blocker', 'major', 'minor', 'note'] as const;
export const SeveritySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof SeveritySchema>;

export const ReviewerIdSchema = z.enum(['codex', 'claude']);
export type ReviewerId = z.infer<typeof ReviewerIdSchema>;

export const MAX_FINDINGS = 100;
const PathSchema = z.string().min(1).max(1024);
/** A path inside the build's repo: relative, and never climbing out of it. */
const RepoPathSchema = PathSchema.refine(
  (p) => !p.startsWith('/') && !p.split(/[\\/]/).includes('..'),
  'must be a path inside the repository',
);

export const RawFindingSchema = z.object({
  severity: SeveritySchema,
  title: z.string().min(1).max(200),
  detail: z.string().max(4000),
  file: PathSchema.optional(),
  line: z.number().int().min(1).optional(),
  suggestion: z.string().max(4000).optional(),
});
export type RawFinding = z.infer<typeof RawFindingSchema>;

export const ReviewOutputSchema = z.object({
  verdict: z.enum(['approve', 'changes']),
  summary: z.string().max(2000),
  findings: z.array(RawFindingSchema).max(MAX_FINDINGS),
});
export type ReviewOutput = z.infer<typeof ReviewOutputSchema>;

export const FindingStateSchema = z.enum(['open', 'sent', 'dismissed', 'fixed']);
export type FindingState = z.infer<typeof FindingStateSchema>;

export const FindingSchema = RawFindingSchema.extend({
  id: z.string().min(1).max(64),
  state: FindingStateSchema,
  sentTo: z.string().optional(),
  sentAt: z.number().optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

export const ReviewSchema = z.object({
  id: z.string(),
  buildId: z.string(),
  round: z.number().int().min(1),
  reviewer: ReviewerIdSchema,
  model: z.string(),
  baseRef: z.string(),
  diffHash: z.string(),
  focus: z.string(),
  status: z.enum(['running', 'done', 'failed', 'cancelled']),
  error: z.string().optional(),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  verdict: z.enum(['approve', 'changes']).optional(),
  summary: z.string().optional(),
  findings: z.array(FindingSchema),
  /** The diff has changed since this review ran. */
  outdated: z.boolean().default(false),
});
export type Review = z.infer<typeof ReviewSchema>;

export const EvidenceSchema = z.object({ sessionId: z.string(), stationUuid: z.string(), at: z.number() });
export type Evidence = z.infer<typeof EvidenceSchema>;

export const ImplementerSchema = z.enum(['claude', 'codex', 'other']);
export const OverridesSchema = z.partialRecord(PhaseSchema, z.enum(['done', 'skipped']));

export const BuildSchema = z.object({
  id: z.string(),
  title: z.string().min(1).max(200),
  cwd: z.string(),
  baseRef: z.string().nullable(),
  sessionIds: z.array(z.string()),
  specPath: RepoPathSchema.nullable(),
  planPath: RepoPathSchema.nullable(),
  implementer: ImplementerSchema,
  phaseOverrides: OverridesSchema,
  evidence: z.partialRecord(PhaseSchema, EvidenceSchema),
  lastEditBy: z.object({ sessionId: z.string(), at: z.number() }).nullable(),
  createdAt: z.number(),
  closedAt: z.number().nullable(),
});
export type Build = z.infer<typeof BuildSchema>;

/** A build as the client sees it: with its derived phases and its reviews, oldest first. */
export const BuildViewSchema = BuildSchema.extend({
  phases: PhaseStatesSchema,
  active: PhaseSchema.nullable(),
  openFindings: z.number(),
  /** The member that findings go to by default; null when no member is known. */
  implementingSessionId: z.string().nullable(),
  reviews: z.array(ReviewSchema),
});
export type BuildView = z.infer<typeof BuildViewSchema>;

/** What a session's entry carries about its build: enough to draw the phase mark. */
export const EntryBuildSchema = z.object({
  id: z.string(),
  title: z.string(),
  phases: PhaseStatesSchema,
  active: PhaseSchema.nullable(),
  openFindings: z.number(),
  /** A review is running. */
  reviewing: z.boolean(),
  closed: z.boolean(),
});
export type EntryBuild = z.infer<typeof EntryBuildSchema>;

// Request bodies
export const CreateBuildBodySchema = z.object({ sessionId: z.string(), title: z.string().min(1).max(200).optional() });
export type CreateBuildBody = z.infer<typeof CreateBuildBodySchema>;

export const PatchBuildBodySchema = z
  .object({
    title: z.string().min(1).max(200),
    baseRef: z.string().min(1).max(200),
    specPath: RepoPathSchema.nullable(),
    planPath: RepoPathSchema.nullable(),
    implementer: ImplementerSchema,
    phaseOverrides: OverridesSchema,
    closed: z.boolean(),
  })
  .partial()
  .strict();
export type PatchBuildBody = z.infer<typeof PatchBuildBodySchema>;

export const BuildSessionBodySchema = z.object({ sessionId: z.string(), member: z.boolean() });
export type BuildSessionBody = z.infer<typeof BuildSessionBodySchema>;

export const StartReviewBodySchema = z.object({
  reviewer: ReviewerIdSchema,
  focus: z.string().max(500).optional(),
  baseRef: z.string().min(1).max(200).optional(),
  model: z.string().min(1).max(100).optional(),
});
export type StartReviewBody = z.infer<typeof StartReviewBodySchema>;

export const PatchFindingBodySchema = z.object({ state: z.enum(['open', 'dismissed']) });
export type PatchFindingBody = z.infer<typeof PatchFindingBodySchema>;

export const SendFindingsBodySchema = z.object({
  findingIds: z.array(z.string()).min(1).max(MAX_FINDINGS),
  sessionId: z.string(),
});
export type SendFindingsBody = z.infer<typeof SendFindingsBodySchema>;

export const ReviewerStatusSchema = z.object({ id: ReviewerIdSchema, ok: z.boolean(), reason: z.string().optional() });
export type ReviewerStatus = z.infer<typeof ReviewerStatusSchema>;

export const ReviewPreviewSchema = z.object({
  files: z.number(), insertions: z.number(), deletions: z.number(), bytes: z.number(), baseRef: z.string(),
});
export type ReviewPreview = z.infer<typeof ReviewPreviewSchema>;

/**
 * Attention and the standing sentence (spec §6.2). `ATTENTION_RULES` is the spec's
 * table, row for row and in order; the first row whose `when` holds wins.
 */
import type { Attention, Brief, Station, StandingSource } from '../../shared/schema';
import { collapseWhitespace, truncateWords } from '../../shared/text';
import { displayText } from './ansi';

export type AttentionInput = {
  brief: Brief;
  live: 'atrium' | 'external' | 'none';
  busy: boolean;
  now: number;
  lastToolPendingSince?: number;
  lastToolName?: string;
  /** One-line summary of the latest tool call (toolSummary); used by "Working — …". */
  lastToolSummary?: string;
};

export type AttentionResult = {
  attention: Attention;
  standing: string;
  standingSource: StandingSource;
  standingAt?: number;
};

type Standing = Omit<AttentionResult, 'attention'>;
type Ctx = AttentionInput & { last: Station | undefined };
export type AttentionRule = { attention: Attention; row: string; when: (c: Ctx) => boolean; standing: (c: Ctx) => Standing };

export const STANDING_MAX = 140;
export const PERMISSION_HINT_MS = 30_000;
const ASK_TOOL = 'AskUserQuestion';

// eslint-disable-next-line no-control-regex
const C1_RE = /[\u0080-\u009F​-‏‪-‮⁦-⁩]/g;

/** Display-safe sentence: no control chars, no emphasis markers, collapsed, ≤ 140 chars. */
export function cleanSentence(s: string): string {
  // Odd-indexed parts are `code spans`: their `*` and `_` are literal, not emphasis.
  const plain = displayText(s)
    .replace(C1_RE, '')
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : stripEmphasis(part)))
    .join('');
  return truncateWords(collapseWhitespace(plain), STANDING_MAX);
}

const stripEmphasis = (s: string): string =>
  s.replace(/\*+|~~/g, '').replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '');

const isBusy = (c: Ctx): boolean => c.live !== 'none' && c.busy;
const lastUnseen = (c: Ctx): boolean => c.last !== undefined && !c.last.seen;
const lastLabel = (c: Ctx): string => c.last?.label || c.brief.goal || 'No prompts yet';

/** The last sentence of the last station's reply, when that reply ends in a question. */
export function inferredQuestion(c: Pick<Ctx, 'last'>): string | null {
  const text = (c.last?.replyExcerpt ?? '').trim();
  if (!text.endsWith('?')) return null;
  const sentences = text.split(/(?<=[.!?])\s+/);
  const sentence = (sentences.at(-1) ?? '').replace(/^…\s*/, '').trim();
  return sentence === '' ? null : sentence;
}

function pendingToolHint(c: Ctx): boolean {
  if (c.live !== 'external' || c.lastToolPendingSince === undefined || c.lastToolName === ASK_TOOL) return false;
  return c.now - c.lastToolPendingSince > PERMISSION_HINT_MS;
}

/** A recap counts only when written at or after the start of the last station. */
function freshRecap(c: Ctx): Brief['recap'] {
  const recap = c.brief.recap;
  return recap !== null && (c.last === undefined || recap.at >= c.last.at) ? recap : null;
}

function fallback(c: Ctx, fromSummary: (s: NonNullable<Brief['summary']>) => string, label: string): Standing {
  const summary = c.brief.summary;
  if (summary !== null) return { standing: fromSummary(summary), standingSource: 'summary', standingAt: summary.generatedAt };
  const recap = freshRecap(c);
  if (recap !== null) return { standing: recap.text, standingSource: 'recap', standingAt: recap.at };
  return { standing: label, standingSource: 'label' };
}

const hintStanding = (c: Ctx): Standing => ({
  standing: `May be waiting for permission in the terminal — \`${c.lastToolName ?? 'a tool'}\``,
  standingSource: 'activity',
});

export const ATTENTION_RULES: readonly AttentionRule[] = [
  {
    attention: 'needs_you', row: 'Atrium-run session with a pending permission or question',
    when: (c) => c.live === 'atrium' && c.brief.pending !== null,
    standing: (c) => ({
      standing: c.brief.pending?.kind === 'permission' ? `Wants to run \`${c.brief.pending.text}\`` : `Asked: ${c.brief.pending?.text ?? ''}`,
      standingSource: 'pending',
    }),
  },
  {
    attention: 'failed', row: 'Last station outcome error',
    when: (c) => c.last?.outcome === 'error',
    standing: (c) => ({
      standing: `Stopped on an error: ${(c.last?.replyExcerpt ?? '').replace(/^API Error:\s*/i, '') || 'unknown error'}`,
      standingSource: 'error', standingAt: c.last?.endedAt ?? c.last?.at,
    }),
  },
  {
    attention: 'working', row: 'Live and busy',
    when: isBusy,
    standing: (c) => (pendingToolHint(c) ? hintStanding(c) : {
      standing: `Working — ${c.lastToolSummary ?? c.lastToolName ?? lastLabel(c)}`, standingSource: 'activity',
    }),
  },
  {
    attention: 'needs_you', row: 'Terminal session whose chain ends on an unanswered AskUserQuestion call',
    when: (c) => c.last?.outcome === 'waiting' && c.brief.pending?.kind === 'question',
    standing: (c) => ({ standing: `Asked: ${c.brief.pending?.text ?? ''}`, standingSource: 'question' }),
  },
  {
    attention: 'working', row: 'Live terminal session with a trailing tool call unanswered for over 30 s (hint)',
    when: pendingToolHint,
    standing: hintStanding,
  },
  {
    attention: 'needs_you', row: 'Not busy, last station unseen, last assistant text ends in a question',
    when: (c) => !isBusy(c) && lastUnseen(c) && inferredQuestion(c) !== null,
    standing: (c) => ({ standing: `Asked: ${inferredQuestion(c) ?? ''}`, standingSource: 'inferred' }),
  },
  {
    attention: 'ready', row: 'Not busy, last station unseen',
    when: (c) => !isBusy(c) && lastUnseen(c),
    standing: (c) => fallback(c, (s) => s.headline, `Finished — ${lastLabel(c)}`),
  },
  {
    attention: 'quiet', row: 'Otherwise',
    when: () => true,
    standing: (c) => fallback(c, (s) => s.standing, lastLabel(c)),
  },
];

export function deriveAttention(input: AttentionInput): AttentionResult {
  const ctx: Ctx = { ...input, last: input.brief.stations.at(-1) };
  const rule = ATTENTION_RULES.find((r) => r.when(ctx)) ?? (ATTENTION_RULES.at(-1) as AttentionRule);
  const { standing, standingSource, standingAt } = rule.standing(ctx);
  return {
    attention: rule.attention,
    standing: cleanSentence(standing),
    standingSource,
    ...(standingAt !== undefined && { standingAt }),
  };
}

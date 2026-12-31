/**
 * Attention and the standing sentence (spec §6.2). `ATTENTION_RULES` is the spec's
 * table, row for row and in order; the first row whose `when` holds wins.
 */
import type { Attention, Brief, Place, ReviewerId, Station, StandingSource } from '../../shared/schema';
import { collapseWhitespace, truncateWords } from '../../shared/text';
import { displayText } from './ansi';
import { EXCERPT_JOIN } from './digest';

export type AttentionInput = {
  brief: Brief;
  live: 'atrium' | 'external' | 'none';
  busy: boolean;
  now: number;
  lastToolPendingSince?: number;
  lastToolName?: string;
  /** One-line summary of the latest tool call (toolSummary); used by "Working — …". */
  lastToolSummary?: string;
  /** A driver error the hub saw end the last turn (crash or driver error), until the next message. */
  failed?: string | null;
  /** Findings of a finished review that wait on the owner, when this is the session they go to. */
  review?: ReviewNeed | null;
  /** On the owner's list: it does not go to Quiet by being read, finished or left alone. */
  kept?: boolean;
  /** The group the owner moved it to, while that holds. */
  place?: Place;
};

/** A finished review's untriaged findings, counted by weight. */
export type ReviewNeed = { reviewer: ReviewerId; blockers: number; majors: number; others: number };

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
/** A summary's "needs you" stops raising a session after a week without activity: by then it is shelved. */
export const NEEDS_YOU_FRESH_MS = 7 * 24 * 60 * 60_000;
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
/** The owner still has it on their list, or has not looked at how it ended. */
const stays = (c: Ctx): boolean => c.kept === true || lastUnseen(c);
const lastLabel = (c: Ctx): string => c.last?.label || c.brief.goal || 'No prompts yet';

const SENTENCE_MIN = 20;
// A sentence ends at `. `, `? ` or `! `, or before a list marker / heading that a
// newline preceded before the excerpt was whitespace-collapsed (`- `, `* `, `• `, `1. `, `## `).
const BOUNDARY_RE = /[.?!](?=\s)|\s(?=(?:[-*•]|\d+[.)]|#{1,6})\s)/g;

/** Opening sentence of a reply excerpt: up to the first boundary after ≥ 20 chars, else all of it. */
export function firstSentence(excerptText: string): string {
  const join = excerptText.indexOf(EXCERPT_JOIN);
  const head = (join >= 0 ? excerptText.slice(0, join) : excerptText).trim();
  for (const m of head.matchAll(BOUNDARY_RE)) {
    const end = m[0].trim() === '' ? m.index : m.index + 1;
    if (end >= SENTENCE_MIN) return head.slice(0, end).trim();
  }
  return head;
}

/** What Claude last said in the last station, else that station's label. */
const lastSaid = (c: Ctx): string => {
  const said = cleanSentence(firstSentence(c.last?.replyExcerpt ?? ''));
  return said === '' ? lastLabel(c) : said;
};

/** A command or tool line as a code span, so its `*` and `_` stay literal and it is set as code. */
const asCode = (s: string): string => `\`${s.replaceAll('`', "'")}\``;

/**
 * What a busy session is on: what Claude last said in this turn, which says what the work is for;
 * before it has said anything, the tool call it is on.
 */
function workingOn(c: Ctx): string {
  const said = c.last?.outcome === 'running' ? cleanSentence(firstSentence(c.last.replyExcerpt)) : '';
  if (said !== '') return said;
  const tool = c.lastToolSummary ?? c.lastToolName;
  return tool === undefined ? lastLabel(c) : asCode(tool);
}

/** The last sentence of the last station's reply, when that reply ends in a question. */
export function inferredQuestion(c: Pick<Ctx, 'last'>): string | null {
  const full = (c.last?.replyExcerpt ?? '').trim();
  if (!full.endsWith('?')) return null;
  const join = full.lastIndexOf(EXCERPT_JOIN);
  const text = join >= 0 ? full.slice(join + EXCERPT_JOIN.length) : full;
  const sentences = text.split(/(?<=[.!?])\s+/);
  const sentence = (sentences.at(-1) ?? '').replace(/^…\s*/, '').trim();
  return sentence === '' ? null : sentence;
}

/**
 * Live in a terminal, not reported busy, and a trailing tool call unanswered. The turn is not over,
 * so it stays Working from the first moment; after 30 s it is likely a permission prompt.
 */
function midTool(c: Ctx): boolean {
  return c.live === 'external' && !c.busy && c.lastToolPendingSince !== undefined && c.lastToolName !== ASK_TOOL;
}

const maybePermission = (c: Ctx): boolean => c.now - (c.lastToolPendingSince ?? c.now) > PERMISSION_HINT_MS;

/**
 * What a summary says the session is waiting on the owner for. It counts only while the summary
 * covers the last turn, that turn ran to its end, and the session has been active within a week.
 * Unlike the unseen-turn rows it does not clear when looked at: looking is not answering.
 */
function summaryNeedsYou(c: Ctx): string | null {
  const { summary } = c.brief;
  const last = c.last;
  const text = summary?.needsYou?.trim() ?? '';
  if (summary === null || last === undefined || text === '') return null;
  if (last.outcome !== 'done' || summary.coversThroughUuid !== last.uuid) return null;
  return c.now - (last.endedAt ?? last.at) <= NEEDS_YOU_FRESH_MS ? text : null;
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

/**
 * A last turn that did not run to its end must say so, whatever a summary or recap
 * written around it says: cut off with a tool call unanswered (nothing is running the
 * session any more), or interrupted. Null when the last turn ended normally.
 */
function cutShort(c: Ctx): string | null {
  if (c.last?.outcome !== 'interrupted') return null;
  const waitingOn = c.live === 'none' && c.lastToolName !== undefined && c.lastToolName !== ASK_TOOL;
  if (waitingOn) return `Cut off while waiting to run ${asCode(c.lastToolSummary ?? c.lastToolName ?? 'a tool')}`;
  return `Interrupted — ${lastSaid(c)}`;
}

/** The last two rows: the cut-short sentence when there is one, else summary, recap or label. */
function restingStanding(c: Ctx, fromSummary: (s: NonNullable<Brief['summary']>) => string, label: (c: Ctx) => string): Standing {
  const short = cutShort(c);
  return short === null ? fallback(c, fromSummary, label(c)) : { standing: short, standingSource: 'label' };
}

const stripApi = (s: string): string => s.replace(/^API Error:\s*/i, '');

/** The error to quote: the transcript's own API error first, else the hub's driver failure. */
function errorText(c: Ctx): string {
  const fromChain = c.last?.outcome === 'error' ? stripApi(c.last.replyExcerpt ?? '') : '';
  return fromChain || stripApi(c.failed ?? '') || 'unknown error';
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
      // The hub already words a permission ("Wants to run `npm test`", "Wants to use WebFetch").
      standing: c.brief.pending?.kind === 'permission' ? c.brief.pending.text : `Asked: ${c.brief.pending?.text ?? ''}`,
      standingSource: 'pending',
    }),
  },
  {
    attention: 'failed', row: 'Last station outcome error, or the hub saw the driver fail',
    when: (c) => c.last?.outcome === 'error' || (c.failed ?? null) !== null,
    standing: (c) => ({
      standing: `Stopped on an error: ${errorText(c)}`,
      standingSource: 'error', standingAt: c.last?.endedAt ?? c.last?.at,
    }),
  },
  {
    attention: 'working', row: 'Live and busy',
    when: isBusy,
    standing: (c) => ({ standing: `Working — ${workingOn(c)}`, standingSource: 'activity' }),
  },
  {
    attention: 'needs_you', row: 'Terminal session whose chain ends on an unanswered AskUserQuestion call',
    when: (c) => c.last?.outcome === 'waiting' && c.brief.pending?.kind === 'question',
    standing: (c) => ({ standing: `Asked: ${c.brief.pending?.text ?? ''}`, standingSource: 'question' }),
  },
  {
    attention: 'working', row: 'Live terminal session, not busy, trailing tool call unanswered (after 30 s, with a permission hint)',
    when: midTool,
    standing: (c) => (maybePermission(c) ? hintStanding(c) : { standing: `Working — ${workingOn(c)}`, standingSource: 'activity' }),
  },
  {
    attention: 'needs_you', row: 'Not busy, and a summary covering the last turn says the session waits on the owner',
    when: (c) => !isBusy(c) && summaryNeedsYou(c) !== null,
    standing: (c) => ({
      standing: summaryNeedsYou(c) ?? '', standingSource: 'summary', standingAt: c.brief.summary?.generatedAt,
    }),
  },
  {
    attention: 'needs_you', row: 'Not busy, on the list or last station unseen, last assistant text ends in a question',
    when: (c) => !isBusy(c) && stays(c) && inferredQuestion(c) !== null,
    standing: (c) => ({ standing: `Asked: ${inferredQuestion(c) ?? ''}`, standingSource: 'inferred' }),
  },
  {
    attention: 'ready', row: 'Not busy, on the list or last station unseen',
    when: (c) => !isBusy(c) && stays(c),
    standing: (c) => restingStanding(c, (s) => s.headline, (x) => `Finished — ${lastSaid(x)}`),
  },
  {
    attention: 'quiet', row: 'Otherwise',
    when: () => true,
    standing: (c) => restingStanding(c, (s) => s.standing, lastSaid),
  },
];

const REVIEWERS: Record<ReviewerId, string> = { codex: 'Codex', claude: 'Claude' };
const counted = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Codex review: 2 blockers, 1 major to triage". */
export function reviewSentence(need: ReviewNeed): string {
  const heavy = [
    ...(need.blockers > 0 ? [counted(need.blockers, 'blocker')] : []),
    ...(need.majors > 0 ? [counted(need.majors, 'major')] : []),
  ];
  const parts = heavy.length === 0 ? [counted(need.others, 'finding')] : need.others > 0 ? [...heavy, `${need.others} more`] : heavy;
  return `${REVIEWERS[need.reviewer]} review: ${parts.join(', ')} to triage`;
}

/**
 * Findings that wait on the owner make their session need the owner, whatever else it is doing.
 * A session that already needs them keeps its own sentence: a question or permission blocks it.
 */
export function withReview(base: AttentionResult, need: ReviewNeed | null | undefined): AttentionResult {
  if (need == null || base.attention === 'needs_you') return base;
  const also = base.attention === 'failed' ? ' · last turn failed' : '';
  return { attention: 'needs_you', standing: cleanSentence(reviewSentence(need) + also), standingSource: 'review' };
}

/**
 * The group the owner chose, over the derived one. Its sentence stays: that is still what happened.
 * It cannot hide a turn that is running or a request Claude is stopped on right now.
 */
function withPlace(base: AttentionResult, c: Ctx): AttentionResult {
  const blocked = c.live === 'atrium' && c.brief.pending !== null;
  return c.place === undefined || isBusy(c) || midTool(c) || blocked ? base : { ...base, attention: c.place };
}

export function deriveAttention(input: AttentionInput): AttentionResult {
  const ctx: Ctx = { ...input, last: input.brief.stations.at(-1) };
  const rule = ATTENTION_RULES.find((r) => r.when(ctx)) ?? (ATTENTION_RULES.at(-1) as AttentionRule);
  const { standing, standingSource, standingAt } = rule.standing(ctx);
  const base: AttentionResult = {
    attention: rule.attention,
    standing: cleanSentence(standing),
    standingSource,
    ...(standingAt !== undefined && { standingAt }),
  };
  return withPlace(withReview(base, input.review), ctx);
}

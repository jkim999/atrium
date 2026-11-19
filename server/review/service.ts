/**
 * Runs reviews. One per build at a time, only when asked, never retried.
 * The owner's request returns as soon as the review is recorded as running;
 * the result arrives through the build store.
 */
import { randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { relative, resolve, isAbsolute } from 'node:path';
import type { Build, Finding, Review, ReviewPreview, ReviewerId, ReviewerStatus, StartReviewBody } from '../../shared/schema';
import { GitError, diffSince, resolveRef, type Diff } from '../build/git';
import { latestDone } from '../build/phases';
import type { BuildStore } from '../build/store';
import { ReviewParseError, reconcile, reviewerName, type ReviewInput } from './prompt';
import { ReviewAborted, type Reviewers } from './reviewer';

export const REVIEW_TIMEOUT_MS = 900_000;
export const TIMED_OUT = 'The review took longer than 15 minutes.';
export const BUILDS_OFF = 'Builds and reviews are switched off.';

export type ReviewErrorCode =
  | 'not_found' | 'review_running' | 'unavailable' | 'no_repo' | 'no_changes' | 'bad_ref' | 'builds_off' | 'not_running';

const STATUS: Record<ReviewErrorCode, number> = {
  not_found: 404, review_running: 409, unavailable: 409, no_repo: 400, no_changes: 400, bad_ref: 400, builds_off: 409, not_running: 409,
};

export class ReviewError extends Error {
  readonly status: number;
  constructor(readonly code: ReviewErrorCode, message: string) {
    super(message);
    this.status = STATUS[code];
  }
}

export type ReviewActivity = { buildId: string; reviewId: string; text: string; elapsedMs: number };

export type ReviewServiceOptions = {
  store: BuildStore;
  reviewers: Reviewers;
  /** False while builds and reviews are switched off. */
  enabled?: () => boolean;
  onActivity?: (e: ReviewActivity) => void;
  now?: () => number;
  timeoutMs?: number;
  /** One line per finished review: build, reviewer, duration, outcome. Never prompt or finding text. */
  log?: (line: string) => void;
};

function fromGit(err: unknown): never {
  if (!(err instanceof GitError)) throw err;
  if (err.code === 'bad_ref') throw new ReviewError('bad_ref', err.message);
  throw new ReviewError('no_repo', err.code === 'git_failed' ? err.message : 'This build is not in a git repository.');
}

/** A spec or plan, read only if it really lies inside the repository (a link pointing out of it does not). */
async function readDoc(cwd: string, path: string | null): Promise<string | null> {
  if (path === null) return null;
  try {
    const [root, file] = await Promise.all([realpath(cwd), realpath(resolve(cwd, path))]);
    const rel = relative(root, file);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

type Running = { abort: AbortController; cancelled: boolean };

export class ReviewService {
  private readonly running = new Map<string, Running>();
  private readonly now: () => number;

  constructor(private readonly o: ReviewServiceOptions) {
    this.now = o.now ?? Date.now;
  }

  async statuses(): Promise<ReviewerStatus[]> {
    const ids = Object.keys(this.o.reviewers) as ReviewerId[];
    return Promise.all(ids.map(async (id) => {
      const state = await this.o.reviewers[id].available();
      return state.ok ? { id, ok: true } : { id, ok: false, reason: state.reason };
    }));
  }

  private build(buildId: string): Build {
    const build = this.o.store.get(buildId);
    if (build === null) throw new ReviewError('not_found', 'Build not found.');
    return build;
  }

  /** The change a review would cover, or why there is nothing to review. */
  private async change(build: Build, baseRef: string | undefined): Promise<{ base: string; diff: Diff }> {
    const ref = baseRef ?? build.baseRef;
    if (ref === null) throw new ReviewError('no_repo', 'This build is not in a git repository.');
    try {
      const base = await resolveRef(build.cwd, ref);
      const diff = await diffSince(build.cwd, base);
      if (diff.files.length === 0) throw new ReviewError('no_changes', `Nothing has changed since \`${base.slice(0, 7)}\`.`);
      return { base, diff };
    } catch (err) {
      if (err instanceof ReviewError) throw err;
      return fromGit(err);
    }
  }

  async preview(buildId: string): Promise<ReviewPreview> {
    const { base, diff } = await this.change(this.build(buildId), undefined);
    return { files: diff.files.length, insertions: diff.insertions, deletions: diff.deletions, bytes: diff.bytes, baseRef: base };
  }

  /** Record a review as running and return it; the reviewer works in the background. */
  async start(buildId: string, body: StartReviewBody): Promise<Review> {
    if (this.o.enabled?.() === false) throw new ReviewError('builds_off', BUILDS_OFF);
    const build = this.build(buildId);
    if (this.running.has(buildId) || this.o.store.running(buildId) !== null) {
      throw new ReviewError('review_running', 'A review of this build is already running.');
    }
    // Held from here so a second request cannot slip in while the checks below wait.
    const slot: Running = { abort: new AbortController(), cancelled: false };
    this.running.set(buildId, slot);
    try {
      const reviewer = this.o.reviewers[body.reviewer];
      const state = await reviewer.available();
      if (!state.ok) throw new ReviewError('unavailable', state.reason);
      const { base, diff } = await this.change(build, body.baseRef);
      const before = this.o.store.reviewsOf(buildId);
      const review = await this.o.store.saveReview({
        id: randomUUID(), buildId, round: before.filter((r) => r.status === 'done').length + 1, reviewer: body.reviewer,
        model: body.model ?? 'default', baseRef: base, diffHash: diff.hash, focus: body.focus ?? '', status: 'running',
        startedAt: this.now(), findings: [], outdated: false,
      });
      const earlier = latestDone(before)?.findings ?? [];
      const prior = earlier.filter((f) => f.state === 'open' || f.state === 'sent');
      const dismissed = earlier.filter((f) => f.state === 'dismissed');
      void this.work(build, review, slot, { diff, prior, dismissed, model: body.model });
      return review;
    } catch (err) {
      this.running.delete(buildId);
      throw err;
    }
  }

  private async work(
    build: Build, review: Review, slot: Running, given: { diff: Diff; prior: Finding[]; dismissed: Finding[]; model: string | undefined },
  ): Promise<void> {
    const timeoutMs = this.o.timeoutMs ?? REVIEW_TIMEOUT_MS;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      slot.abort.abort();
    }, timeoutMs);
    let end: Partial<Review>;
    try {
      const [specText, planText] = await Promise.all([readDoc(build.cwd, build.specPath), readDoc(build.cwd, build.planPath)]);
      const input: ReviewInput = {
        cwd: build.cwd, baseRef: review.baseRef, diff: given.diff, specText, planText, focus: review.focus, prior: given.prior, dismissed: given.dismissed,
      };
      const { reply, model } = await this.o.reviewers[review.reviewer].review({
        input,
        ...(given.model !== undefined && { model: given.model }),
        signal: slot.abort.signal,
        onActivity: (text) => this.o.onActivity?.({
          buildId: build.id, reviewId: review.id, text, elapsedMs: this.now() - review.startedAt,
        }),
      });
      if (slot.abort.signal.aborted) throw new ReviewAborted();
      end = { status: 'done', model, verdict: reply.verdict, summary: reply.summary, findings: reconcile(given.prior, reply) };
    } catch (err) {
      end = this.failure(err, slot, timedOut, review.reviewer);
    } finally {
      clearTimeout(timer);
    }
    const endedAt = this.now();
    this.running.delete(build.id);
    try {
      // The build may have been removed while the reviewer worked; there is then nothing to record.
      if (this.o.store.get(build.id) !== null) await this.o.store.saveReview({ ...review, ...end, endedAt });
    } catch (err) {
      console.warn(`[atrium] could not record review ${review.id}:`, (err as Error).message);
      this.o.store.settleLocally({ ...review, status: 'failed', error: 'The review finished but could not be saved.', endedAt });
    }
    this.o.log?.(`review build=${build.id} reviewer=${review.reviewer} ms=${endedAt - review.startedAt} outcome=${end.status}`);
  }

  private failure(err: unknown, slot: Running, timedOut: boolean, reviewer: ReviewerId): Partial<Review> {
    if (timedOut) return { status: 'failed', error: TIMED_OUT };
    if (slot.cancelled || err instanceof ReviewAborted) return { status: 'cancelled', error: 'Cancelled.' };
    if (err instanceof ReviewParseError) return { status: 'failed', error: err.message };
    const reason = err instanceof Error && err.message !== '' ? err.message.split('\n')[0]?.slice(0, 300) : 'unknown error';
    return { status: 'failed', error: `${reviewerName(reviewer)} could not finish the review: ${reason}` };
  }

  /** Stop a running review. Its record is settled by the worker a moment later. */
  cancel(buildId: string, reviewId: string): Review {
    const review = this.o.store.review(buildId, reviewId);
    if (review === null) throw new ReviewError('not_found', 'Review not found.');
    const slot = this.running.get(buildId);
    if (review.status !== 'running' || slot === undefined) throw new ReviewError('not_running', 'This review is not running.');
    slot.cancelled = true;
    slot.abort.abort();
    return review;
  }

  /** Cancel whatever runs for these builds (all of them when none are named). */
  cancelAll(): void {
    for (const slot of this.running.values()) {
      slot.cancelled = true;
      slot.abort.abort();
    }
  }

  /** Mark the latest finished review outdated when the code has changed since it ran (or current again when it has not). */
  async refreshOutdated(buildId: string): Promise<void> {
    if (this.o.enabled?.() === false) return;
    const build = this.o.store.get(buildId);
    const last = build === null ? null : latestDone(this.o.store.reviewsOf(buildId));
    if (build === null || last === null) return;
    let hash: string;
    try {
      hash = (await diffSince(build.cwd, last.baseRef)).hash;
    } catch {
      return;
    }
    const outdated = hash !== last.diffHash;
    // The git call took a while: the review is changed as it stands now, so triage done meanwhile is kept.
    const now = this.o.store.review(buildId, last.id);
    if (now !== null && now.status === 'done' && now.outdated !== outdated) await this.o.store.patchReview(buildId, last.id, { outdated });
  }

  shutdown(): void {
    this.cancelAll();
  }
}

/**
 * Builds and their reviews, one directory per build under `ATRIUM_HOME/builds`.
 * Everything is held in memory after `load` (there are few builds) and written
 * through on every change.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BuildSchema, ReviewSchema, type Brief, type Build, type BuildView, type EntryBuild, type Finding,
  type PatchBuildBody, type Review,
} from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import { readJson, writeJsonAtomic } from '../store/files';
import { evidenceFrom, implementingSession, openFindings, phasesOf } from './phases';

export const STOPPED_REVIEW = 'Atrium stopped while this review was running';

/** Emitted as `'changed'` after every persisted change; `sessionIds` are the members to recompute. */
export type BuildChange = { kind: 'build' | 'review' | 'removed'; buildId: string; sessionIds: string[] };

export class BuildStoreError extends Error {
  constructor(readonly code: 'not_found' | 'in_another_build' | 'bad_id', message: string) {
    super(message);
  }
}

function checkId(id: string): string {
  if (!SESSION_ID_RE.test(id)) throw new BuildStoreError('bad_id', `invalid id "${id}"`);
  return id;
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

export class BuildStore extends EventEmitter {
  private builds: ReadonlyMap<string, Build> = new Map();
  private reviews: ReadonlyMap<string, readonly Review[]> = new Map();
  /** Bumped on every change; lets the index know a session's build inputs moved. */
  private stamp = 0;

  constructor(private readonly atriumHome: string, private readonly now: () => number = Date.now) {
    super();
  }

  private get root(): string {
    return join(this.atriumHome, 'builds');
  }

  private buildPath(id: string): string {
    return join(this.root, checkId(id), 'build.json');
  }

  private reviewPath(buildId: string, reviewId: string): string {
    return join(this.root, checkId(buildId), 'reviews', `${checkId(reviewId)}.json`);
  }

  /** Read every build. A review left `running` by a previous process can never finish: it is failed. */
  async load(): Promise<void> {
    const builds = new Map<string, Build>();
    const reviews = new Map<string, readonly Review[]>();
    for (const id of (await names(this.root)).filter((name) => SESSION_ID_RE.test(name))) {
      const build = await readJson<Build | null>(this.buildPath(id), BuildSchema.nullable(), null);
      if (build === null || build.id !== id) continue;
      builds.set(id, build);
      reviews.set(id, await this.loadReviews(id));
    }
    this.builds = builds;
    this.reviews = reviews;
  }

  private async loadReviews(buildId: string): Promise<Review[]> {
    const files = (await names(join(this.root, buildId, 'reviews'))).filter((f) => SESSION_ID_RE.test(f.replace(/\.json$/, '')));
    const read = await Promise.all(
      files.map((f) => readJson<Review | null>(join(this.root, buildId, 'reviews', f), ReviewSchema.nullable(), null)),
    );
    const found = read.filter((r): r is Review => r !== null).sort((a, b) => a.startedAt - b.startedAt);
    return Promise.all(found.map(async (review) => {
      if (review.status !== 'running') return review;
      const failed: Review = { ...review, status: 'failed', error: STOPPED_REVIEW, endedAt: this.now() };
      await writeJsonAtomic(this.reviewPath(buildId, review.id), failed);
      return failed;
    }));
  }

  get version(): number {
    return this.stamp;
  }

  list(): Build[] {
    return [...this.builds.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): Build | null {
    return this.builds.get(id) ?? null;
  }

  buildOf(sessionId: string): Build | null {
    return this.list().find((b) => b.sessionIds.includes(sessionId)) ?? null;
  }

  reviewsOf(buildId: string): Review[] {
    return [...(this.reviews.get(buildId) ?? [])];
  }

  review(buildId: string, reviewId: string): Review | null {
    return this.reviewsOf(buildId).find((r) => r.id === reviewId) ?? null;
  }

  running(buildId: string): Review | null {
    return this.reviewsOf(buildId).find((r) => r.status === 'running') ?? null;
  }

  view(buildId: string, present: (id: string) => boolean = () => true): BuildView | null {
    const build = this.get(buildId);
    if (build === null) return null;
    const reviews = this.reviewsOf(buildId);
    return {
      ...build,
      ...phasesOf(build, reviews),
      openFindings: openFindings(reviews),
      implementingSessionId: implementingSession(build, present),
      reviews,
    };
  }

  /** The part of a build a session's entry carries. */
  entryView(buildId: string): EntryBuild | null {
    const build = this.get(buildId);
    if (build === null) return null;
    const reviews = this.reviewsOf(buildId);
    return {
      id: build.id,
      title: build.title,
      ...phasesOf(build, reviews),
      openFindings: openFindings(reviews),
      reviewing: reviews.some((r) => r.status === 'running'),
      closed: build.closedAt !== null,
    };
  }

  private need(id: string): Build {
    const build = this.get(id);
    if (build === null) throw new BuildStoreError('not_found', 'Build not found.');
    return build;
  }

  private async put(build: Build, extraSessions: readonly string[] = []): Promise<Build> {
    const parsed = BuildSchema.parse(build);
    const path = this.buildPath(parsed.id);
    const before = this.builds;
    // Memory first: a change made while this one is being written starts from it, not from before it.
    const next = new Map([...this.builds, [parsed.id, parsed]]);
    this.builds = next;
    try {
      await writeJsonAtomic(path, parsed);
    } catch (err) {
      if (this.builds === next) this.builds = before;
      throw err;
    }
    this.announce('build', parsed.id, [...parsed.sessionIds, ...extraSessions]);
    return parsed;
  }

  private announce(kind: BuildChange['kind'], buildId: string, sessionIds: readonly string[]): void {
    this.stamp += 1;
    this.emit('changed', { kind, buildId, sessionIds: [...new Set(sessionIds)] } satisfies BuildChange);
  }

  create(input: { title: string; cwd: string; baseRef: string | null; sessionId: string }): Promise<Build> {
    if (this.buildOf(input.sessionId) !== null) {
      throw new BuildStoreError('in_another_build', 'This session is already in a build.');
    }
    return this.put({
      id: randomUUID(), title: input.title, cwd: input.cwd, baseRef: input.baseRef, sessionIds: [input.sessionId],
      specPath: null, planPath: null, implementer: 'claude', phaseOverrides: {}, evidence: {}, lastEditBy: null,
      createdAt: this.now(), closedAt: null,
    });
  }

  patch(id: string, patch: PatchBuildBody): Promise<Build> {
    const { closed, ...rest } = patch;
    const build = this.need(id);
    const closedAt = closed === undefined ? build.closedAt : closed ? (build.closedAt ?? this.now()) : null;
    return this.put({ ...build, ...rest, closedAt });
  }

  setMember(id: string, sessionId: string, member: boolean): Promise<Build> {
    const build = this.need(id);
    const other = this.buildOf(sessionId);
    if (member && other !== null && other.id !== id) {
      throw new BuildStoreError('in_another_build', 'This session is already in another build.');
    }
    const rest = build.sessionIds.filter((s) => s !== sessionId);
    return this.put({ ...build, sessionIds: member ? [...rest, sessionId] : rest }, [sessionId]);
  }

  /** Record what a member session's brief shows about the phases. Quiet when it shows nothing new. */
  async observe(sessionId: string, brief: Brief): Promise<void> {
    const build = this.buildOf(sessionId);
    if (build === null) return;
    const found = evidenceFrom(build, sessionId, brief);
    if (found !== null) await this.put({ ...build, ...found });
  }

  async remove(id: string): Promise<void> {
    const build = this.need(id);
    await rm(join(this.root, checkId(id)), { recursive: true, force: true });
    this.builds = new Map([...this.builds].filter(([key]) => key !== id));
    this.reviews = new Map([...this.reviews].filter(([key]) => key !== id));
    this.announce('removed', id, build.sessionIds);
  }

  async saveReview(review: Review): Promise<Review> {
    const build = this.need(review.buildId);
    const parsed = ReviewSchema.parse(review);
    const path = this.reviewPath(build.id, parsed.id);
    const others = this.reviewsOf(build.id).filter((r) => r.id !== parsed.id);
    const next = [...others, parsed].sort((a, b) => a.startedAt - b.startedAt);
    const before = this.reviews;
    // Memory first, as in `put`: two findings triaged at once must not undo each other.
    this.reviews = new Map([...this.reviews, [build.id, next]]);
    try {
      await writeJsonAtomic(path, parsed);
    } catch (err) {
      // Not on disk, so not in memory either, unless something newer has been saved since.
      if (this.reviews.get(build.id) === next) this.reviews = before;
      throw err;
    }
    this.announce('review', build.id, build.sessionIds);
    return parsed;
  }

  /** Change some fields of a review as it stands now (never as it stood when the caller last read it). */
  patchReview(buildId: string, reviewId: string, patch: Partial<Omit<Review, 'id' | 'buildId' | 'findings'>>): Promise<Review> {
    const review = this.review(buildId, reviewId);
    if (review === null) throw new BuildStoreError('not_found', 'Review not found.');
    return this.saveReview({ ...review, ...patch });
  }

  /**
   * Record a review's end in memory only, for when it could not be written: a review must never
   * stay `running` with nothing running it. On the next start the file's `running` is failed by `load`.
   */
  settleLocally(review: Review): void {
    const build = this.get(review.buildId);
    if (build === null) return;
    const others = this.reviewsOf(build.id).filter((r) => r.id !== review.id);
    this.reviews = new Map([...this.reviews, [build.id, [...others, review].sort((a, b) => a.startedAt - b.startedAt)]]);
    this.announce('review', build.id, build.sessionIds);
  }

  patchFindings(buildId: string, reviewId: string, ids: readonly string[], patch: Partial<Finding>): Promise<Review> {
    const review = this.review(buildId, reviewId);
    if (review === null) throw new BuildStoreError('not_found', 'Review not found.');
    const findings = review.findings.map((f) => (ids.includes(f.id) ? { ...f, ...patch } : f));
    return this.saveReview({ ...review, findings });
  }
}

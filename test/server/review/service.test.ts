import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BuildStore } from '../../../server/build/store';
import { FakeReviewer } from '../../../server/review/fake-reviewer';
import type { ReviewInput } from '../../../server/review/prompt';
import type { Reviewers } from '../../../server/review/reviewer';
import { ReviewError, ReviewService, TIMED_OUT, type ReviewServiceOptions } from '../../../server/review/service';
import type { Review } from '../../../shared/schema';
import { S1 } from '../build/fixtures';

let home: string;
let repo: string;
let store: BuildStore;
let buildId: string;
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }).toString().trim();

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'atrium-review-home-'));
  repo = mkdtempSync(join(tmpdir(), 'atrium-review-repo-'));
  git('init', '-q', '-b', 'main');
  mkdirSync(join(repo, 'docs'));
  writeFileSync(join(repo, 'docs/spec.md'), 'THE SPEC');
  writeFileSync(join(repo, 'a.ts'), 'export const a = 1;\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init');
  writeFileSync(join(repo, 'a.ts'), 'export const a = 2;\n');
  store = new BuildStore(home);
  await store.load();
  const build = await store.create({ title: 'B', cwd: repo, baseRef: git('rev-parse', 'HEAD'), sessionId: S1 });
  await store.patch(build.id, { specPath: 'docs/spec.md' });
  buildId = build.id;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

const fakes = (over: Partial<Reviewers> = {}): Reviewers => ({ codex: new FakeReviewer('codex'), claude: new FakeReviewer('claude'), ...over });
const service = (over: Partial<ReviewServiceOptions> = {}): ReviewService => new ReviewService({ store, reviewers: fakes(), ...over });
const code = (p: Promise<unknown>): Promise<unknown> => p.then(() => 'resolved', (e: unknown) => (e instanceof ReviewError ? e.code : e));

/** Wait until the build's newest review has left `running`. */
async function settled(): Promise<Review> {
  await vi.waitFor(() => expect(store.running(buildId)).toBeNull());
  return store.reviewsOf(buildId).at(-1) as Review;
}

describe('ReviewService', () => {
  it('runs a review to its findings', async () => {
    const activity = vi.fn();
    const log = vi.fn();
    const started = await service({ onActivity: activity, log }).start(buildId, { reviewer: 'codex', focus: 'the limiter' });
    expect(started).toMatchObject({ status: 'running', round: 1, reviewer: 'codex', focus: 'the limiter' });
    const done = await settled();
    expect(done).toMatchObject({ status: 'done', verdict: 'changes', model: 'fake-reviewer', outdated: false });
    expect(done.findings).toHaveLength(4);
    expect(done.findings.every((f) => f.state === 'open')).toBe(true);
    expect(done.diffHash).toMatch(/^[0-9a-f]{64}$/);
    expect(activity).toHaveBeenCalledWith(expect.objectContaining({ buildId, reviewId: started.id, text: 'git diff' }));
    expect(log).toHaveBeenCalledTimes(1);
    const line = log.mock.calls[0]?.[0] as string;
    expect(line).toMatch(/outcome=done/);
    expect(line).not.toContain(done.findings[0]?.title);
  });

  it('gives the reviewer the spec, and the earlier findings in the next round', async () => {
    const seen: ReviewInput[] = [];
    const codex = new FakeReviewer('codex', {
      script: (input) => {
        seen.push(input);
        return input.prior.length === 0
          ? { verdict: 'changes', summary: 's', fixed: [], findings: [{ severity: 'major', title: 'One', detail: 'd' }, { severity: 'minor', title: 'Two', detail: 'd' }] }
          : { verdict: 'approve', summary: 'ok', fixed: [input.prior[0]?.id ?? ''], findings: [] };
      },
    });
    const s = service({ reviewers: fakes({ codex }) });
    await s.start(buildId, { reviewer: 'codex' });
    const first = await settled();
    await store.patchFindings(buildId, first.id, [first.findings[1]?.id ?? ''], { state: 'dismissed' });
    await s.start(buildId, { reviewer: 'codex' });
    const second = await settled();
    expect(seen[0]?.specText).toBe('THE SPEC');
    expect(seen[1]?.prior.map((f) => f.title)).toEqual(['One']);
    expect(second).toMatchObject({ round: 2, verdict: 'approve' });
    expect(second.findings.map((f) => [f.title, f.state])).toEqual([['One', 'fixed']]);
  });

  it('runs one review per build at a time', async () => {
    const s = service({ reviewers: fakes({ codex: new FakeReviewer('codex', { delayMs: 30 }) }) });
    const [a, b] = await Promise.all([code(s.start(buildId, { reviewer: 'codex' })), code(s.start(buildId, { reviewer: 'codex' }))]);
    expect([a, b].sort()).toEqual(['resolved', 'review_running']);
    await settled();
    expect(await code(s.start(buildId, { reviewer: 'codex' }))).toBe('resolved');
    await settled();
  });

  it('can be cancelled, and reviewed again afterwards', async () => {
    const s = service({ reviewers: fakes({ codex: new FakeReviewer('codex', { delayMs: 5000 }) }) });
    const started = await s.start(buildId, { reviewer: 'codex' });
    s.cancel(buildId, started.id);
    expect(await settled()).toMatchObject({ status: 'cancelled', findings: [] });
    expect(() => s.cancel(buildId, started.id)).toThrow(/not running/);
    expect(store.view(buildId)?.phases.review).not.toBe('active');
  });

  it('gives up after the time limit', async () => {
    const s = service({ timeoutMs: 20, reviewers: fakes({ codex: new FakeReviewer('codex', { delayMs: 5000 }) }) });
    await s.start(buildId, { reviewer: 'codex' });
    expect(await settled()).toMatchObject({ status: 'failed', error: TIMED_OUT });
  });

  it('keeps nothing from an answer it cannot read, and says why', async () => {
    const s = service({ reviewers: fakes({ codex: new FakeReviewer('codex', { script: () => '{"verdict": "approve"' }) }) });
    await s.start(buildId, { reviewer: 'codex' });
    const failed = await settled();
    expect(failed).toMatchObject({ status: 'failed', findings: [] });
    expect(failed.error).toMatch(/did not return a review/);
  });

  it('names a reviewer that broke, in one line', async () => {
    const broken = new FakeReviewer('codex', { script: () => { throw new Error('stream closed\n  at somewhere'); } });
    await service({ reviewers: fakes({ codex: broken }) }).start(buildId, { reviewer: 'codex' });
    expect((await settled()).error).toBe('Codex could not finish the review: stream closed');
  });

  it('does not call a reviewer it cannot use, or without something to review', async () => {
    const review = vi.fn();
    const codex = Object.assign(new FakeReviewer('codex', { availability: { ok: false, reason: 'Codex is not signed in.' } }), { review });
    const s = service({ reviewers: fakes({ codex }) });
    expect(await code(s.start(buildId, { reviewer: 'codex' }))).toBe('unavailable');
    expect(await s.statuses()).toEqual([{ id: 'codex', ok: false, reason: 'Codex is not signed in.' }, { id: 'claude', ok: true }]);

    const claude = Object.assign(new FakeReviewer('claude'), { review });
    const t = service({ reviewers: fakes({ claude }) });
    expect(await code(t.start(buildId, { reviewer: 'claude', baseRef: 'nope' }))).toBe('bad_ref');
    git('checkout', '-q', '--', 'a.ts');
    expect(await code(t.start(buildId, { reviewer: 'claude' }))).toBe('no_changes');
    expect(await code(t.preview(buildId))).toBe('no_changes');
    await store.patch(buildId, { baseRef: 'abc1234' });
    expect(await code(t.start(buildId, { reviewer: 'claude' }))).toBe('bad_ref');
    const plain = mkdtempSync(join(tmpdir(), 'atrium-plain-'));
    const other = await store.create({ title: 'P', cwd: plain, baseRef: null, sessionId: 'a0000009-0000-4000-8000-000000000009' });
    expect(await code(t.start(other.id, { reviewer: 'claude' }))).toBe('no_repo');
    rmSync(plain, { recursive: true });
    expect(await code(t.start('b0000009-0000-4000-8000-000000000009', { reviewer: 'claude' }))).toBe('not_found');
    expect(review).not.toHaveBeenCalled();
    expect(store.reviewsOf(buildId)).toEqual([]);
  });

  it('describes the change before a review is asked for', async () => {
    expect(await service().preview(buildId)).toMatchObject({ files: 1, insertions: 1, deletions: 1 });
  });

  it('does not read a spec that points out of the repository', async () => {
    const outside = join(home, 'secret.md');
    writeFileSync(outside, 'SECRET');
    symlinkSync(outside, join(repo, 'docs/linked.md'));
    await store.patch(buildId, { specPath: 'docs/linked.md' });
    const seen: ReviewInput[] = [];
    const codex = new FakeReviewer('codex', { script: (input) => { seen.push(input); return { verdict: 'approve', summary: '', fixed: [], findings: [] }; } });
    await service({ reviewers: fakes({ codex }) }).start(buildId, { reviewer: 'codex' });
    await settled();
    expect(seen[0]?.specText).toBeNull();
  });

  it('marks a review outdated when the code changes, and current when it changes back', async () => {
    const s = service();
    await s.start(buildId, { reviewer: 'codex' });
    await settled();
    await s.refreshOutdated(buildId);
    expect(store.reviewsOf(buildId).at(-1)?.outdated).toBe(false);
    writeFileSync(join(repo, 'a.ts'), 'export const a = 3;\n');
    await s.refreshOutdated(buildId);
    expect(store.reviewsOf(buildId).at(-1)?.outdated).toBe(true);
    writeFileSync(join(repo, 'a.ts'), 'export const a = 2;\n');
    await s.refreshOutdated(buildId);
    expect(store.reviewsOf(buildId).at(-1)?.outdated).toBe(false);
  });

  it('keeps triage done while it was checking whether the code moved on', async () => {
    const s = service();
    await s.start(buildId, { reviewer: 'codex' });
    const done = await settled();
    writeFileSync(join(repo, 'a.ts'), 'export const a = 3;\n');
    const checking = s.refreshOutdated(buildId);
    await store.patchFindings(buildId, done.id, [done.findings[0]?.id ?? ''], { state: 'dismissed' });
    await checking;
    const after = store.review(buildId, done.id);
    expect(after?.outdated).toBe(true);
    expect(after?.findings[0]?.state).toBe('dismissed');
  });

  it('counts the contents of a new file: editing it makes the review outdated', async () => {
    writeFileSync(join(repo, 'fresh.ts'), 'one\n');
    const s = service();
    await s.start(buildId, { reviewer: 'codex' });
    await settled();
    writeFileSync(join(repo, 'fresh.ts'), 'two\n');
    await s.refreshOutdated(buildId);
    expect(store.reviewsOf(buildId).at(-1)?.outdated).toBe(true);
  });

  it('never leaves a review running when its result cannot be saved', async () => {
    const s = service({ reviewers: fakes({ codex: new FakeReviewer('codex', { delayMs: 10 }) }) });
    await s.start(buildId, { reviewer: 'codex' });
    const save = vi.spyOn(store, 'saveReview').mockRejectedValue(new Error('ENOSPC'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failed = await settled();
    expect(failed).toMatchObject({ status: 'failed', error: 'The review finished but could not be saved.' });
    save.mockRestore();
    warn.mockRestore();
    expect(await code(s.start(buildId, { reviewer: 'codex' }))).toBe('resolved');
    await settled();
  });

  it('does not check for stale reviews while builds are switched off', async () => {
    let on = true;
    const s = service({ enabled: () => on });
    await s.start(buildId, { reviewer: 'codex' });
    await settled();
    writeFileSync(join(repo, 'a.ts'), 'export const a = 3;\n');
    on = false;
    await s.refreshOutdated(buildId);
    expect(store.reviewsOf(buildId).at(-1)?.outdated).toBe(false);
  });

  it('refuses while builds are switched off, and stops what runs on shutdown', async () => {
    expect(await code(service({ enabled: () => false }).start(buildId, { reviewer: 'codex' }))).toBe('builds_off');
    const s = service({ reviewers: fakes({ codex: new FakeReviewer('codex', { delayMs: 5000 }) }) });
    await s.start(buildId, { reviewer: 'codex' });
    s.shutdown();
    expect((await settled()).status).toBe('cancelled');
  });

  it('records nothing for a build removed while it was reviewed', async () => {
    const s = service({ reviewers: fakes({ codex: new FakeReviewer('codex', { delayMs: 20 }) }) });
    await s.start(buildId, { reviewer: 'codex' });
    await store.remove(buildId);
    await new Promise((r) => setTimeout(r, 80));
    expect(store.get(buildId)).toBeNull();
  });
});

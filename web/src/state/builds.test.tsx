import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApiForTests } from '../api/client';
import { makeBuildView, makeReview } from '../build/fixtures';
import { applyBuildEvent, loadBuild, removeBuild, resetBuildsForTests, setFinding, startReview, useBuilds } from './builds';

const SESSION = 'a0000001-0000-4000-8000-000000000001';
let restore: () => void;
const api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() };

beforeEach(() => {
  resetBuildsForTests();
  for (const fn of Object.values(api)) fn.mockReset();
  restore = setApiForTests(api);
});
afterEach(() => restore());

describe('builds store', () => {
  it('keeps what the server sends and what the socket pushes', async () => {
    const build = makeBuildView(SESSION);
    api.get.mockResolvedValue(build);
    await loadBuild(build.id);
    expect(api.get).toHaveBeenCalledWith(`/builds/${build.id}`);
    expect(useBuilds.getState().byId[build.id]?.title).toBe('Rate limits');
    applyBuildEvent({ type: 'build.changed', build: { ...build, title: 'Limits' } });
    expect(useBuilds.getState().byId[build.id]?.title).toBe('Limits');
    applyBuildEvent({ type: 'build.removed', buildId: build.id, sessionIds: [SESSION] });
    expect(useBuilds.getState().byId[build.id]).toBeUndefined();
  });

  it('places a review among its build\'s as soon as the server answers', async () => {
    const build = makeBuildView(SESSION);
    applyBuildEvent({ type: 'build.changed', build });
    const running = makeReview({ status: 'running', findings: [], endedAt: undefined });
    api.post.mockResolvedValue(running);
    await startReview(build.id, { reviewer: 'codex', focus: 'auth' });
    expect(api.post).toHaveBeenCalledWith(`/builds/${build.id}/reviews`, { reviewer: 'codex', focus: 'auth' });
    expect(useBuilds.getState().byId[build.id]?.reviews.map((r) => r.status)).toEqual(['running']);
    api.patch.mockResolvedValue(makeReview());
    await setFinding(build.id, running.id, 'f 1', 'dismissed');
    expect(api.patch).toHaveBeenCalledWith(`/builds/${build.id}/reviews/${running.id}/findings/f%201`, { state: 'dismissed' });
    expect(useBuilds.getState().byId[build.id]?.reviews.map((r) => r.status)).toEqual(['done']);
  });

  it('shows what a running review is doing until it ends', () => {
    const running = makeReview({ status: 'running', findings: [] });
    const build = makeBuildView(SESSION, { reviews: [running] });
    applyBuildEvent({ type: 'build.changed', build });
    applyBuildEvent({ type: 'review.activity', buildId: build.id, reviewId: running.id, text: 'git diff', elapsedMs: 900 });
    expect(useBuilds.getState().activity[build.id]).toMatchObject({ text: 'git diff', reviewId: running.id });
    applyBuildEvent({ type: 'build.changed', build: { ...build, reviews: [makeReview()] } });
    expect(useBuilds.getState().activity[build.id]).toBeUndefined();
  });

  it('forgets a build it removed', async () => {
    const build = makeBuildView(SESSION);
    applyBuildEvent({ type: 'build.changed', build });
    api.delete.mockResolvedValue({});
    await removeBuild(build.id);
    expect(useBuilds.getState().byId).toEqual({});
  });
});

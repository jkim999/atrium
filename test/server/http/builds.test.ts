import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { FakeReviewer } from '../../../server/review/fake-reviewer';
import type { BuildView, Review } from '../../../shared/schema';
import { startRunServer, type RunServer } from '../run/helpers';
import { collect, until } from './helpers';

let s: RunServer;
let repo: string;
const sockets: WebSocket[] = [];
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }).toString().trim();

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'atrium-build-routes-'));
  git('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'a.ts'), 'export const a = 1;\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init');
});
afterEach(async () => {
  for (const w of sockets.splice(0)) w.terminate();
  await s?.stop();
  rmSync(repo, { recursive: true, force: true });
});

const idle = (id: string): Promise<boolean> => until(() => s.runner.has(id) && !s.runner.busy(id), 5000);

async function session(prompt = 'hello'): Promise<string> {
  const res = await s.api('/api/sessions', { body: { cwd: repo, prompt } });
  expect(res.status).toBe(200);
  await idle(res.body.data.id);
  return res.body.data.id as string;
}

async function tracked(): Promise<{ sessionId: string; build: BuildView }> {
  const sessionId = await session();
  const res = await s.api('/api/builds', { body: { sessionId } });
  expect(res.status).toBe(201);
  writeFileSync(join(repo, 'a.ts'), 'export const a = 2;\n');
  return { sessionId, build: res.body.data };
}

const view = async (id: string): Promise<BuildView> => (await s.api(`/api/builds/${id}`)).body.data;

async function reviewed(buildId: string): Promise<Review> {
  expect((await s.api(`/api/builds/${buildId}/reviews`, { body: { reviewer: 'codex' } })).status).toBe(202);
  return until(async () => {
    const last = (await view(buildId)).reviews.at(-1);
    return last !== undefined && last.status !== 'running' ? last : false;
  });
}

describe('build routes', () => {
  it('tracks a session as a build, from the commit it stands on', async () => {
    s = await startRunServer({ standard: false });
    const { sessionId, build } = await tracked();
    expect(build).toMatchObject({ sessionIds: [sessionId], baseRef: git('rev-parse', 'HEAD'), cwd: expect.stringContaining('atrium-build-routes-'), openFindings: 0 });
    expect(build.title.length).toBeGreaterThan(0);
    expect((await s.api('/api/builds')).body.data).toHaveLength(1);
    await until(async () => (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.build?.id === build.id);
    expect((await s.api('/api/builds', { body: { sessionId } })).status).toBe(409);
  });

  it('changes a build, and refuses what is not a change it knows', async () => {
    s = await startRunServer({ standard: false });
    const { build } = await tracked();
    const patched = await s.api(`/api/builds/${build.id}`, { method: 'PATCH', body: { title: 'Limits', phaseOverrides: { explore: 'done' }, specPath: 'docs/spec.md' } });
    expect(patched.body.data).toMatchObject({ title: 'Limits', specPath: 'docs/spec.md', phases: { explore: 'done' } });
    expect((await s.api(`/api/builds/${build.id}`, { method: 'PATCH', body: { baseRef: 'no-such-ref' } })).body.error.code).toBe('bad_ref');
    expect((await s.api(`/api/builds/${build.id}`, { method: 'PATCH', body: { baseRef: 'HEAD' } })).body.data.baseRef).toMatch(/^[0-9a-f]{40}$/);
    for (const body of [{}, { cwd: '/etc' }, { specPath: '../x.md' }]) {
      expect((await s.api(`/api/builds/${build.id}`, { method: 'PATCH', body })).status).toBe(400);
    }
    const closed = await s.api(`/api/builds/${build.id}`, { method: 'PATCH', body: { closed: true } });
    expect(closed.body.data.closedAt).toBeGreaterThan(0);
    expect((await s.api('/api/builds')).body.data).toHaveLength(0);
    expect((await s.api('/api/builds?closed=1')).body.data).toHaveLength(1);
  });

  it('adds and removes sessions, one build each', async () => {
    s = await startRunServer({ standard: false });
    const { sessionId, build } = await tracked();
    const second = await session('second');
    const added = await s.api(`/api/builds/${build.id}/sessions`, { body: { sessionId: second, member: true } });
    expect(added.body.data.sessionIds).toEqual([sessionId, second]);
    const third = await session('third');
    const other = (await s.api('/api/builds', { body: { sessionId: third } })).body.data as BuildView;
    expect((await s.api(`/api/builds/${other.id}/sessions`, { body: { sessionId: second, member: true } })).body.error.code).toBe('in_another_build');
    const removed = await s.api(`/api/builds/${build.id}/sessions`, { body: { sessionId: second, member: false } });
    expect(removed.body.data.sessionIds).toEqual([sessionId]);
    const unknown = '00000000-0000-4000-8000-00000000dead';
    expect((await s.api(`/api/builds/${build.id}/sessions`, { body: { sessionId: unknown, member: true } })).status).toBe(404);
  });

  it('a fork joins its source\'s build', async () => {
    s = await startRunServer({ standard: false });
    const { sessionId, build } = await tracked();
    const fork = (await s.api(`/api/sessions/${sessionId}/fork`, { body: { text: 'another way' } })).body.data;
    expect((await view(build.id)).sessionIds).toEqual([sessionId, fork.id]);
  });

  it('reviews a build and pushes the result', async () => {
    s = await startRunServer({ standard: false });
    const { build } = await tracked();
    const ws = await s.connect();
    sockets.push(ws);
    const got = collect(ws);
    ws.send(JSON.stringify({ type: 'auth', token: s.token }));
    await until(() => s.sockets.authedCount > 0);
    expect((await s.api('/api/reviewers')).body.data).toEqual([{ id: 'codex', ok: true }, { id: 'claude', ok: true }]);
    expect((await s.api(`/api/builds/${build.id}/review-preview`)).body.data).toMatchObject({ files: 1, insertions: 1, deletions: 1 });
    const done = await reviewed(build.id);
    expect(done).toMatchObject({ status: 'done', verdict: 'changes', round: 1 });
    expect(done.findings).toHaveLength(4);
    await until(() => got.some((e) => e.type === 'build.changed' && e.build.reviews.at(-1)?.status === 'done' && e.build.openFindings === 4));
    expect(got.some((e) => e.type === 'review.activity' && e.buildId === build.id)).toBe(true);
    expect((await view(build.id)).active).toBe('review');
  });

  it('runs one review at a time and can cancel it', async () => {
    s = await startRunServer({ standard: false, reviewers: { codex: new FakeReviewer('codex', { delayMs: 3000 }), claude: new FakeReviewer('claude') } });
    const { build } = await tracked();
    const started = await s.api(`/api/builds/${build.id}/reviews`, { body: { reviewer: 'codex' } });
    expect(started.status).toBe(202);
    expect((await s.api(`/api/builds/${build.id}/reviews`, { body: { reviewer: 'claude' } })).body.error.code).toBe('review_running');
    expect((await s.api(`/api/builds/${build.id}`, { method: 'DELETE' })).body.error.code).toBe('review_running');
    expect((await s.api(`/api/builds/${build.id}/reviews/${started.body.data.id}/cancel`, { body: {} })).status).toBe(200);
    await until(async () => (await view(build.id)).reviews.at(-1)?.status === 'cancelled');
    expect((await s.api(`/api/builds/${build.id}/reviews/${started.body.data.id}/cancel`, { body: {} })).body.error.code).toBe('not_running');
    expect((await s.api(`/api/builds/${build.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await s.api(`/api/builds/${build.id}`)).status).toBe(404);
  });

  it('says why there is nothing to review', async () => {
    s = await startRunServer({ standard: false });
    const sessionId = await session();
    const build = (await s.api('/api/builds', { body: { sessionId } })).body.data as BuildView;
    expect((await s.api(`/api/builds/${build.id}/review-preview`)).body.error).toMatchObject({ code: 'no_changes' });
    expect((await s.api(`/api/builds/${build.id}/reviews`, { body: { reviewer: 'codex' } })).body.error.code).toBe('no_changes');
    expect((await s.api(`/api/builds/${build.id}/reviews`, { body: { reviewer: 'gpt' } })).status).toBe(400);
  });

  it('dismisses and restores a finding', async () => {
    s = await startRunServer({ standard: false });
    const { build } = await tracked();
    const review = await reviewed(build.id);
    const fid = review.findings[3]?.id;
    const path = `/api/builds/${build.id}/reviews/${review.id}/findings/${fid}`;
    expect((await s.api(path, { method: 'PATCH', body: { state: 'dismissed' } })).body.data.findings[3].state).toBe('dismissed');
    expect((await view(build.id)).openFindings).toBe(3);
    expect((await s.api(path, { method: 'PATCH', body: { state: 'open' } })).body.data.findings[3].state).toBe('open');
    expect((await s.api(path, { method: 'PATCH', body: { state: 'sent' } })).status).toBe(400);
    expect((await s.api(`/api/builds/${build.id}/reviews/${review.id}/findings/nope`, { method: 'PATCH', body: { state: 'open' } })).status).toBe(404);
  });

  it('sends only the findings the owner chose, to a member, and marks them once they went', async () => {
    s = await startRunServer({ standard: false });
    const { sessionId, build } = await tracked();
    const review = await reviewed(build.id);
    const [first, second, third] = review.findings.map((f) => f.id) as [string, string, string];
    const send = (body: unknown) => s.api(`/api/builds/${build.id}/reviews/${review.id}/send`, { body });
    const stationsBefore = (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.stationCount as number;

    expect((await send({ findingIds: [first, 'not-a-finding'], sessionId })).body.error.code).toBe('bad_finding');
    const outsider = await session('outsider');
    expect((await send({ findingIds: [first], sessionId: outsider })).body.error.code).toBe('not_a_member');
    expect((await send({ findingIds: [], sessionId })).status).toBe(400);
    expect((await view(build.id)).openFindings).toBe(4);
    expect((await s.api(`/api/sessions/${sessionId}`)).body.data.entry.stationCount).toBe(stationsBefore);

    const sent = await send({ findingIds: [first, second], sessionId });
    expect(sent.status).toBe(200);
    expect(sent.body.data.findings.map((f: { state: string }) => f.state)).toEqual(['sent', 'sent', 'open', 'open']);
    expect(sent.body.data.findings[0]).toMatchObject({ sentTo: sessionId });
    await idle(sessionId);
    const timeline = (await s.api(`/api/sessions/${sessionId}/timeline`)).text;
    expect(timeline).toContain('Findings from a review of this work by Codex');
    expect(timeline).toContain(review.findings[0]?.title);
    expect(timeline).not.toContain(review.findings[2]?.title);
    expect((await send({ findingIds: [first], sessionId })).body.error.code).toBe('bad_finding');

    await until(async () => (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.attention === 'needs_you');
    expect((await s.api(`/api/sessions/${sessionId}`)).body.data.entry).toMatchObject({ standingSource: 'review' });
    await s.api(`/api/builds/${build.id}/reviews/${review.id}/findings/${third}`, { method: 'PATCH', body: { state: 'dismissed' } });
    await s.api(`/api/builds/${build.id}/reviews/${review.id}/findings/${review.findings[3]?.id}`, { method: 'PATCH', body: { state: 'dismissed' } });
    await until(async () => (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.attention !== 'needs_you');
    expect((await view(build.id)).active).toBeNull();
  });

  it('sends findings once when asked twice at the same moment', async () => {
    s = await startRunServer({ standard: false });
    const { sessionId, build } = await tracked();
    const review = await reviewed(build.id);
    const body = { findingIds: [review.findings[0]?.id], sessionId };
    const turns = async (): Promise<number> => (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.stationCount;
    const before = await turns();
    const both = await Promise.all([1, 2].map(() => s.api(`/api/builds/${build.id}/reviews/${review.id}/send`, { body })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    await idle(sessionId);
    await until(async () => (await turns()) > before);
    expect(await turns()).toBe(before + 1);
  });

  it('continues a stopped session to deliver findings', async () => {
    s = await startRunServer({ standard: false });
    const { sessionId, build } = await tracked();
    const review = await reviewed(build.id);
    s.runner.shutdown();
    await until(() => !s.runner.has(sessionId));
    const sent = await s.api(`/api/builds/${build.id}/reviews/${review.id}/send`, { body: { findingIds: [review.findings[0]?.id], sessionId } });
    expect(sent.status).toBe(200);
    expect(s.runner.has(sessionId)).toBe(true);
  });

  it('marks a review outdated once the code has moved on', async () => {
    s = await startRunServer({ standard: false });
    const { build } = await tracked();
    await reviewed(build.id);
    expect((await view(build.id)).reviews.at(-1)?.outdated).toBe(false);
    writeFileSync(join(repo, 'a.ts'), 'export const a = 3;\n');
    expect((await view(build.id)).reviews.at(-1)?.outdated).toBe(true);
  });

  it('is switched off with one setting, and comes back whole', async () => {
    s = await startRunServer({ standard: false });
    const { sessionId, build } = await tracked();
    const review = await reviewed(build.id);
    await until(async () => (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.attention === 'needs_you');
    expect((await s.api('/api/settings', { method: 'PATCH', body: { builds: false } })).body.data.builds).toBe(false);
    await until(async () => (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.build === undefined);
    expect((await s.api(`/api/sessions/${sessionId}`)).body.data.entry.attention).not.toBe('needs_you');
    expect((await s.api(`/api/builds/${build.id}/reviews`, { body: { reviewer: 'codex' } })).body.error.code).toBe('builds_off');
    expect((await s.api('/api/builds', { body: { sessionId: await session('x') } })).body.error.code).toBe('builds_off');
    expect((await s.api(`/api/builds/${build.id}/reviews/${review.id}/send`, { body: { findingIds: [review.findings[0]?.id], sessionId } })).body.error.code).toBe('builds_off');
    await s.api('/api/settings', { method: 'PATCH', body: { builds: true } });
    await until(async () => (await s.api(`/api/sessions/${sessionId}`)).body.data.entry.build?.openFindings === 4);
  });

  it('needs the token and a well-formed id', async () => {
    s = await startRunServer({ standard: false });
    expect((await s.raw('/api/builds')).status).toBe(401);
    expect((await s.raw('/api/reviewers')).status).toBe(401);
    expect((await s.api('/api/builds/..%2F..%2Fetc')).status).toBe(400);
    expect((await s.api('/api/builds/00000000-0000-4000-8000-00000000dead')).status).toBe(404);
    expect((await s.api('/api/builds/not-an-id/reviews', { body: { reviewer: 'codex' } })).status).toBe(400);
  });
});

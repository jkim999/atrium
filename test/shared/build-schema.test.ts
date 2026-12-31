import { describe, expect, it } from 'vitest';
import {
  BuildSchema, PatchBuildBodySchema, ReviewOutputSchema, ReviewSchema, SessionEntrySchema, type Build,
} from '../../shared/schema';
import { isPlanPath, isSpecPath } from '../../shared/build-paths';

const build: Build = {
  id: 'b0000001-0000-4000-8000-000000000001', title: 'Rate limits', cwd: '/repo', baseRef: 'abc1234', sessionIds: ['s1'],
  specPath: 'docs/specs/a.md', planPath: null, implementer: 'claude', phaseOverrides: { plan: 'skipped' },
  evidence: { explore: { sessionId: 's1', stationUuid: 'u1', at: 1 } }, lastEditBy: null, createdAt: 1, closedAt: null,
};

describe('build schemas', () => {
  it('round-trips a build and a review', () => {
    expect(BuildSchema.parse(JSON.parse(JSON.stringify(build)))).toEqual(build);
    const review = ReviewSchema.parse({
      id: 'r1', buildId: build.id, round: 1, reviewer: 'codex', model: 'default', baseRef: 'abc1234', diffHash: 'h', focus: '',
      status: 'done', startedAt: 1, findings: [{ id: 'f1', state: 'open', severity: 'blocker', title: 't', detail: 'd' }],
    });
    expect(review.outdated).toBe(false);
  });

  it('refuses a spec path that leaves the repository', () => {
    expect(BuildSchema.safeParse({ ...build, specPath: '../secrets.md' }).success).toBe(false);
    expect(BuildSchema.safeParse({ ...build, specPath: '/etc/passwd' }).success).toBe(false);
  });

  it('refuses unknown keys in a patch', () => {
    expect(PatchBuildBodySchema.safeParse({ title: 'x' }).success).toBe(true);
    expect(PatchBuildBodySchema.safeParse({ cwd: '/elsewhere' }).success).toBe(false);
  });

  it('bounds what a reviewer may return', () => {
    const finding = { severity: 'minor', title: 't', detail: 'd' };
    expect(ReviewOutputSchema.safeParse({ verdict: 'changes', summary: '', findings: Array(101).fill(finding) }).success).toBe(false);
    expect(ReviewOutputSchema.safeParse({ verdict: 'changes', summary: '', findings: [{ ...finding, severity: 'fatal' }] }).success).toBe(false);
  });

  it('keeps an entry without a build valid', () => {
    const entry = {
      id: 'x', title: 't', cwd: '/r', project: 'r', createdAt: 1, updatedAt: 1, sortAt: 1, origin: 'atrium', live: 'none', attention: 'quiet',
      standing: '', standingSource: 'review', stationCount: 0, unseenStations: 0, tail: [], pinned: false, archived: false,
    };
    expect(SessionEntrySchema.parse(entry).build).toBeUndefined();
  });

  it('tells spec and plan paths apart', () => {
    expect(isSpecPath('docs/superpowers/specs/2026-11-19-x-design.md')).toBe(true);
    expect(isSpecPath('notes/login-design.md')).toBe(true);
    expect(isPlanPath('docs/superpowers/plans/2026-11-19-x.md')).toBe(true);
    expect(isPlanPath('/Users/a/.claude/plans/quiet-fox.md')).toBe(true);
    expect(isSpecPath('src/specs.ts')).toBe(false);
    expect(isPlanPath('src/plans/run.ts')).toBe(false);
  });
});

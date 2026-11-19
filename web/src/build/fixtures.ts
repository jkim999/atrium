import type { BuildView, EntryBuild, Finding, PhaseStates, Review } from '@shared/schema';

export const BUILD_ID = 'b0000001-0000-4000-8000-000000000001';
export const REVIEW_ID = 'c0000001-0000-4000-8000-000000000001';

export const phases = (over: Partial<PhaseStates> = {}): PhaseStates => ({
  explore: 'done', spec: 'done', plan: 'skipped', implement: 'active', review: 'ahead', ...over,
});

export function makeEntryBuild(over: Partial<EntryBuild> = {}): EntryBuild {
  return { id: BUILD_ID, title: 'Rate limits', phases: phases(), active: 'implement', openFindings: 0, reviewing: false, closed: false, ...over };
}

export function makeFinding(id: string, over: Partial<Finding> = {}): Finding {
  return { id, state: 'open', severity: 'major', title: `Finding ${id}`, detail: `Detail of ${id}`, ...over };
}

export function makeReview(over: Partial<Review> = {}): Review {
  return {
    id: REVIEW_ID, buildId: BUILD_ID, round: 1, reviewer: 'codex', model: 'default', baseRef: 'abc1234', diffHash: 'h', focus: '',
    status: 'done', startedAt: 1_000, endedAt: 2_000, verdict: 'changes', summary: 'One path is wrong.', outdated: false,
    findings: [
      makeFinding('f1', { severity: 'blocker', title: 'Limit checked too late', file: 'src/limiter.ts', line: 12, suggestion: 'Check first.' }),
      makeFinding('f2', { severity: 'major', title: 'No test for anonymous callers' }),
      makeFinding('f3', { severity: 'minor', title: 'Window length written twice' }),
    ],
    ...over,
  };
}

export function makeBuildView(sessionId: string, over: Partial<BuildView> = {}): BuildView {
  const reviews = over.reviews ?? [];
  const done = reviews.findLast((r) => r.status === 'done');
  return {
    id: BUILD_ID, title: 'Rate limits', cwd: '/home/dev/harbor', baseRef: 'abc1234def5678abc1234def5678abc1234def56', sessionIds: [sessionId],
    specPath: 'docs/specs/limits-design.md', planPath: null, implementer: 'claude', phaseOverrides: {},
    evidence: { explore: { sessionId, stationUuid: 'u1', at: 1 }, spec: { sessionId, stationUuid: 'u2', at: 2 } },
    lastEditBy: { sessionId, at: 3 }, createdAt: 1, closedAt: null,
    phases: phases(), active: 'implement', openFindings: done?.findings.filter((f) => f.state === 'open').length ?? 0,
    implementingSessionId: sessionId, reviews, ...over,
  };
}

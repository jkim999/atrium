import { describe, expect, it } from 'vitest';
import { evidenceFrom, implementingSession, isSettled, openFindings, phasesOf } from '../../../server/build/phases';
import { S1, S2, brief, build, finding, review } from './fixtures';

const ev = (at: number, sessionId = S1) => ({ sessionId, stationUuid: `u${at}`, at });
const states = (b: ReturnType<typeof build>, reviews: Parameters<typeof phasesOf>[1] = []) => {
  const { phases, active } = phasesOf(b, reviews);
  return [phases.explore, phases.spec, phases.plan, phases.implement, phases.review, active].join(' ');
};

describe('phasesOf', () => {
  it('starts in Explore, with or without a turn', () => {
    expect(states(build())).toBe('active ahead ahead ahead ahead explore');
    expect(states(build({ evidence: { explore: ev(1) } }))).toBe('active ahead ahead ahead ahead explore');
  });

  it('follows the furthest evidence and marks what was passed over as skipped', () => {
    expect(states(build({ evidence: { explore: ev(1), spec: ev(2) } }))).toBe('done active ahead ahead ahead spec');
    expect(states(build({ evidence: { explore: ev(1), plan: ev(2) } }))).toBe('done skipped active ahead ahead plan');
    expect(states(build({ evidence: { explore: ev(1), spec: ev(2), plan: ev(3), implement: ev(4) } })))
      .toBe('done done done active ahead implement');
  });

  it('counts a hand-set spec or plan path as evidence', () => {
    expect(states(build({ specPath: 'docs/spec.md' }))).toBe('skipped active ahead ahead ahead spec');
    expect(states(build({ planPath: 'docs/plan.md' }))).toBe('skipped skipped active ahead ahead plan');
  });

  const built = build({ evidence: { explore: ev(1), spec: ev(2), plan: ev(3), implement: ev(4) } });

  it('stays in Implement while a review runs, fails or is cancelled', () => {
    for (const status of ['running', 'failed', 'cancelled'] as const) {
      expect(states(built, [review({ status })])).toBe('done done done active ahead implement');
    }
  });

  it('is in Review while findings are open, and done once they are settled', () => {
    expect(states(built, [review({ findings: [finding('f1')] })])).toBe('done done done done active review');
    expect(states(built, [review({ findings: [finding('f1', { state: 'sent' })] })])).toBe('done done done done done ');
    expect(states(built, [review({ verdict: 'approve' })])).toBe('done done done done done ');
  });

  it('returns to Review when the code changed after a settled review', () => {
    expect(states(built, [review({ outdated: true })])).toBe('done done done done active review');
  });

  it('reads the latest finished review, not an earlier one', () => {
    const reviews = [review({ findings: [finding('f1')] }), review({ round: 2, verdict: 'approve' })];
    expect(states(built, reviews)).toBe('done done done done done ');
    expect(openFindings(reviews)).toBe(0);
  });

  it('lets an override finish the active phase or skip one ahead', () => {
    const atSpec = build({ evidence: { explore: ev(1), spec: ev(2) } });
    expect(states({ ...atSpec, phaseOverrides: { spec: 'done' } })).toBe('done done active ahead ahead plan');
    expect(states({ ...atSpec, phaseOverrides: { spec: 'done', plan: 'skipped' } })).toBe('done done skipped active ahead implement');
    expect(states({ ...atSpec, phaseOverrides: { plan: 'skipped' } })).toBe('done active skipped ahead ahead spec');
    expect(states({ ...built, phaseOverrides: { implement: 'done', review: 'skipped' } })).toBe('done done done done skipped ');
  });

  it('shows a closed build as finished', () => {
    expect(states(build({ evidence: { explore: ev(1), implement: ev(2) }, closedAt: 9 }))).toBe('done skipped skipped done skipped ');
  });
});

describe('evidenceFrom', () => {
  it('records each phase at the first station that shows it', () => {
    const b = brief([
      { uuid: 'u1', at: 1 },
      { uuid: 'u2', at: 2, files: ['/repo/docs/specs/limits-design.md'] },
      { uuid: 'u3', at: 3, files: ['/repo/docs/plans/limits.md'] },
      { uuid: 'u4', at: 4, files: ['/repo/src/limiter.ts'] },
      { uuid: 'u5', at: 5, files: ['/repo/src/routes.ts', '/repo/docs/specs/limits-design.md'] },
    ]);
    const found = evidenceFrom(build(), S1, b);
    expect(found?.evidence).toEqual({
      explore: { sessionId: S1, stationUuid: 'u1', at: 1 }, spec: { sessionId: S1, stationUuid: 'u2', at: 2 },
      plan: { sessionId: S1, stationUuid: 'u3', at: 3 }, implement: { sessionId: S1, stationUuid: 'u4', at: 4 },
    });
    expect(found?.specPath).toBe('docs/specs/limits-design.md');
    expect(found?.planPath).toBe('docs/plans/limits.md');
    expect(found?.lastEditBy).toEqual({ sessionId: S1, at: 5 });
  });

  it('adds nothing the second time', () => {
    const b = brief([{ uuid: 'u1', at: 1, files: ['/repo/src/a.ts'] }]);
    const first = evidenceFrom(build(), S1, b);
    expect(first).not.toBeNull();
    expect(evidenceFrom(build({ ...first }), S1, b)).toBeNull();
  });

  it('keeps earlier evidence and a hand-set path', () => {
    const start = build({ specPath: 'SPEC.md', evidence: { explore: { sessionId: S2, stationUuid: 'x', at: 0 } } });
    const found = evidenceFrom(start, S1, brief([{ uuid: 'u1', at: 1, files: ['/repo/docs/specs/other.md', '/repo/SPEC.md'] }]));
    expect(found?.specPath).toBe('SPEC.md');
    expect(found?.evidence.explore?.sessionId).toBe(S2);
    expect(found?.evidence.implement).toBeUndefined();
  });

  it('does not take a spec or plan edit, or code written before the plan, for the build', () => {
    const b = brief([
      { uuid: 'u1', at: 1, files: ['/repo/src/spike.ts'] },
      { uuid: 'u2', at: 2, files: ['/repo/docs/plans/p.md'] },
      { uuid: 'u3', at: 3, files: ['/repo/docs/plans/p.md'] },
    ]);
    expect(evidenceFrom(build({ evidence: { plan: { sessionId: S2, stationUuid: 'p', at: 2 } } }), S1, b)?.evidence.implement).toBeUndefined();
  });

  it('leaves a plan outside the repository without a path', () => {
    const found = evidenceFrom(build(), S1, brief([{ uuid: 'u1', at: 1, files: ['/Users/x/.claude/plans/quiet-fox.md'] }]));
    expect(found?.evidence.plan).toBeDefined();
    expect(found?.planPath).toBeNull();
  });
});

describe('review helpers', () => {
  it('settles when nothing is open', () => {
    expect(isSettled(review({ findings: [finding('a', { state: 'dismissed' }), finding('b', { state: 'fixed' })] }))).toBe(true);
    expect(isSettled(review({ findings: [finding('a')] }))).toBe(false);
    expect(isSettled(review({ status: 'failed' }))).toBe(false);
  });

  it('sends findings to whoever last edited, else the newest member still there', () => {
    const b = build({ sessionIds: [S1, S2], lastEditBy: { sessionId: S1, at: 5 } });
    expect(implementingSession(b, () => true)).toBe(S1);
    expect(implementingSession(b, (id) => id !== S1)).toBe(S2);
    expect(implementingSession({ ...b, sessionIds: [S2] }, () => true)).toBe(S2);
    expect(implementingSession(b, () => false)).toBeNull();
  });
});

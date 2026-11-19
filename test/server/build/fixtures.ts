import type { Brief, Build, Finding, Review } from '../../../shared/schema';

export const BUILD_ID = 'b0000001-0000-4000-8000-000000000001';
export const S1 = 'a0000001-0000-4000-8000-000000000001';
export const S2 = 'a0000002-0000-4000-8000-000000000002';

export function build(over: Partial<Build> = {}): Build {
  return {
    id: BUILD_ID, title: 'Rate limits', cwd: '/repo', baseRef: 'abc1234', sessionIds: [S1], specPath: null, planPath: null,
    implementer: 'claude', phaseOverrides: {}, evidence: {}, lastEditBy: null, createdAt: 1, closedAt: null, ...over,
  };
}

type StationInit = { uuid: string; at: number; files?: string[] };

export function brief(stations: StationInit[], sessionId = S1): Brief {
  return {
    sessionId, goal: 'g', files: [], tasks: [], pending: null, delta: null, recap: null, summary: null, unreadableLines: 0,
    stations: stations.map((s, index) => ({
      uuid: s.uuid, index, outcome: 'done', seen: true, kind: 'prompt', at: s.at, prompt: 'p', label: 'l',
      activity: { edits: 0, reads: 0, commands: 0, searches: 0, agents: 0, errors: 0 }, toolCalls: 0,
      files: s.files ?? [], replyExcerpt: '',
    })),
  };
}

export function finding(id: string, over: Partial<Finding> = {}): Finding {
  return { id, state: 'open', severity: 'major', title: `Finding ${id}`, detail: 'detail', ...over };
}

let reviewCount = 0;
export function review(over: Partial<Review> = {}): Review {
  reviewCount += 1;
  const n = String(reviewCount).padStart(12, '0');
  return {
    id: `c0000000-0000-4000-8000-${n}`, buildId: BUILD_ID, round: 1, reviewer: 'codex', model: 'default', baseRef: 'abc1234',
    diffHash: 'h1', focus: '', status: 'done', startedAt: reviewCount, endedAt: reviewCount + 1, verdict: 'changes',
    summary: 's', findings: [], outdated: false, ...over,
  };
}

/**
 * A build's phases (spec §4). Evidence is gathered from a member session's brief
 * the first time it is seen and kept; the five states are derived from the stored
 * evidence, the owner's overrides and the build's reviews.
 */
import { isAbsolute, relative, resolve } from 'node:path';
import { isPlanPath, isSpecPath } from '../../shared/build-paths';
import {
  PHASES, type Brief, type Build, type Evidence, type Phase, type PhaseState, type PhaseStates, type Review,
} from '../../shared/schema';

export type EvidencePatch = Pick<Build, 'evidence' | 'lastEditBy' | 'specPath' | 'planPath'>;

/** The path as the repo knows it, or null when it lies outside the repo. */
function repoPath(cwd: string, file: string): string | null {
  const rel = relative(cwd, isAbsolute(file) ? file : resolve(cwd, file));
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : rel;
}

function samePath(cwd: string, file: string, known: string | null): boolean {
  return known !== null && repoPath(cwd, file) === known;
}

/** What this brief adds to the build's evidence; null when it adds nothing. */
export function evidenceFrom(build: Build, sessionId: string, brief: Brief): EvidencePatch | null {
  const evidence: Partial<Record<Phase, Evidence>> = { ...build.evidence };
  let { specPath, planPath, lastEditBy } = build;
  const mark = (phase: Phase, station: Brief['stations'][number]): void => {
    evidence[phase] ??= { sessionId, stationUuid: station.uuid, at: station.at };
  };
  const isDoc = (file: string): boolean =>
    isSpecPath(file) || isPlanPath(file) || samePath(build.cwd, file, specPath) || samePath(build.cwd, file, planPath);

  for (const station of brief.stations) {
    mark('explore', station);
    const spec = station.files.find(isSpecPath);
    if (spec !== undefined) {
      mark('spec', station);
      specPath ??= repoPath(build.cwd, spec);
    }
    const plan = station.files.find(isPlanPath);
    if (plan !== undefined) {
      mark('plan', station);
      planPath ??= repoPath(build.cwd, plan);
    }
    if (!station.files.some((file) => !isDoc(file))) continue;
    // Code written before the plan (or the spec, when there is no plan) is exploration, not the build.
    const gate = evidence.plan ?? evidence.spec;
    if (gate === undefined || station.at >= gate.at) mark('implement', station);
    if (lastEditBy === null || station.at > lastEditBy.at) lastEditBy = { sessionId, at: station.at };
  }

  const next: EvidencePatch = { evidence, lastEditBy, specPath, planPath };
  const before: EvidencePatch = {
    evidence: build.evidence, lastEditBy: build.lastEditBy, specPath: build.specPath, planPath: build.planPath,
  };
  return JSON.stringify(next) === JSON.stringify(before) ? null : next;
}

/** The newest review that ran to its end. */
export function latestDone(reviews: readonly Review[]): Review | null {
  return reviews.findLast((r) => r.status === 'done') ?? null;
}

export function isSettled(review: Review): boolean {
  return review.status === 'done' && review.findings.every((f) => f.state !== 'open');
}

/** Findings of the latest finished review that the owner has not triaged. */
export function openFindings(reviews: readonly Review[]): number {
  return latestDone(reviews)?.findings.filter((f) => f.state === 'open').length ?? 0;
}

function hasEvidence(build: Build, phase: Phase, reviews: readonly Review[]): boolean {
  if (build.evidence[phase] !== undefined) return true;
  if (phase === 'spec') return build.specPath !== null;
  if (phase === 'plan') return build.planPath !== null;
  return phase === 'review' && latestDone(reviews) !== null;
}

export function phasesOf(build: Build, reviews: readonly Review[]): { phases: PhaseStates; active: Phase | null } {
  const last = latestDone(reviews);
  const reviewed = last !== null && isSettled(last) && !last.outdated;
  const finished = (phase: Phase): boolean =>
    build.phaseOverrides[phase] !== undefined || (phase === 'review' && reviewed);
  // The furthest phase reached; an override on it moves the work on to the next one.
  let at = Math.max(PHASES.findLastIndex((phase) => hasEvidence(build, phase, reviews)), 0);
  while (at < PHASES.length && finished(PHASES[at] as Phase)) at += 1;
  const closed = build.closedAt !== null;
  const activeIndex = closed || at >= PHASES.length ? -1 : at;

  const state = (phase: Phase, i: number): PhaseState => {
    const override = build.phaseOverrides[phase];
    if (override !== undefined) return override;
    if (i === activeIndex) return 'active';
    if (activeIndex >= 0 && i > activeIndex) return 'ahead';
    return hasEvidence(build, phase, reviews) ? 'done' : 'skipped';
  };
  const phases = Object.fromEntries(PHASES.map((phase, i) => [phase, state(phase, i)])) as PhaseStates;
  return { phases, active: activeIndex < 0 ? null : (PHASES[activeIndex] as Phase) };
}

/**
 * The member findings go to: whoever last edited files, while it is still a member that
 * exists; otherwise the newest member that does.
 */
export function implementingSession(build: Build, present: (id: string) => boolean): string | null {
  const editor = build.lastEditBy?.sessionId;
  if (editor !== undefined && build.sessionIds.includes(editor) && present(editor)) return editor;
  return build.sessionIds.findLast(present) ?? null;
}

import { PHASES, type EntryBuild, type Phase, type PhaseState, type PhaseStates } from '@shared/schema';
import { useEffect, useRef } from 'react';
import { useReducedMotion } from '../ui/motion';
import './build.css';

export const PHASE_LABELS: Record<Phase, string> = {
  explore: 'Explore', spec: 'Spec', plan: 'Plan', implement: 'Implement', review: 'Review',
};

const STATE_WORDS: Record<PhaseState, string> = { done: 'done', active: 'in progress', ahead: 'not started', skipped: 'skipped' };

type Summary = Pick<EntryBuild, 'phases' | 'active' | 'openFindings' | 'reviewing' | 'closed'>;

/** Where a build stands, in a word or two: "Review · 3 to triage", "Implement", "Done". */
export function phaseSentence(build: Summary): string {
  if (build.closed) return 'Done';
  if (build.active === null) return 'Reviewed';
  const label = PHASE_LABELS[build.active];
  if (build.openFindings > 0) return `${label} · ${build.openFindings} to triage`;
  return build.reviewing ? `${label} · review running` : label;
}

export type PhaseTrackProps = {
  phases: PhaseStates;
  /** The review has findings waiting for the owner. */
  needsOwner: boolean;
  /** `mark`: five short segments, decorative. `full`: a labelled button per phase. */
  size: 'mark' | 'full';
  /** Phases that lead somewhere when selected; the others are shown but do nothing. */
  reachable?: ReadonlySet<Phase>;
  onPhase?: (phase: Phase) => void;
};

/** The phases that completed since the last render (none on the first): their segments draw out. */
function useJustDone(phases: PhaseStates): ReadonlySet<Phase> {
  const before = useRef<PhaseStates | null>(null);
  const reduced = useReducedMotion();
  const was = before.current;
  useEffect(() => {
    before.current = phases;
  }, [phases]);
  if (was === null || reduced) return new Set();
  return new Set(PHASES.filter((phase) => phases[phase] === 'done' && was[phase] !== 'done'));
}

/**
 * A build's five phases as stretches of track (DESIGN.md, "Phase track"): solid when done,
 * solid ending in a ring when active, a hairline when ahead, a gap when skipped. Never discs:
 * a disc is a turn.
 */
export function PhaseTrack({ phases, needsOwner, size, reachable, onPhase }: PhaseTrackProps) {
  const drawn = useJustDone(phases);
  const segment = (phase: Phase) => (
    <span
      className="ptrack__segment"
      data-state={phases[phase]}
      data-needs-owner={(needsOwner && phase === 'review' && phases[phase] === 'active') || undefined}
      data-drawn={drawn.has(phase) ? '' : undefined}
    />
  );
  if (size === 'mark') {
    return (
      <span className="phase-track" data-size="mark" aria-hidden="true">
        {PHASES.map((phase) => <span key={phase} className="ptrack__phase" data-phase={phase}>{segment(phase)}</span>)}
      </span>
    );
  }
  return (
    <ol className="phase-track" data-size="full" aria-label="Phases">
      {PHASES.map((phase) => {
        const leads = reachable?.has(phase) === true && onPhase !== undefined;
        return (
          <li key={phase} className="ptrack__phase" data-phase={phase}>
            <button
              type="button"
              className="ptrack__button"
              aria-label={`${PHASE_LABELS[phase]}, ${STATE_WORDS[phases[phase]]}`}
              aria-disabled={!leads || undefined}
              title={leads ? `Go to where ${PHASE_LABELS[phase]} began` : undefined}
              onClick={leads ? () => onPhase(phase) : undefined}
            >
              {segment(phase)}
              <span className="ptrack__label" data-state={phases[phase]}>{PHASE_LABELS[phase]}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The phase mark of a title block: the track, small, and the phase as a word. On a Network row
 * (`compact`) the word stands alone: the row's standing sentence already says what waits, and
 * the project and branch need the room.
 */
export function PhaseMark({ build, compact = false }: { build: EntryBuild; compact?: boolean }) {
  const sentence = phaseSentence(build);
  const word = compact ? (sentence.split(' · ')[0] ?? sentence) : sentence;
  return (
    <span className="phase-mark" data-phase-mark="" data-needs-owner={build.openFindings > 0 || undefined} title={`Build: ${build.title}`}>
      <PhaseTrack phases={build.phases} needsOwner={build.openFindings > 0} size="mark" />
      <span className="phase-mark__word" aria-hidden="true">{word}</span>
      <span className="visually-hidden">{`Build: ${build.title}. ${sentence.replace(' · ', ', ')}.`}</span>
    </span>
  );
}

import type { Outcome } from '@shared/schema';
import type { ReactElement } from 'react';

export type StationGlyphProps = {
  outcome: Outcome;
  /** Unseen stations are drawn in amber: they are the owner's to read. */
  unseen?: boolean;
  size?: number;
};

const WORDS: Record<Outcome, string> = {
  done: 'finished',
  running: 'running',
  interrupted: 'interrupted',
  error: 'stopped on an error',
  waiting: 'waiting for you',
};

/** The outcome in words, for labels and screen readers. */
export function outcomeWord(outcome: Outcome): string {
  return WORDS[outcome];
}

/* The Line's station vocabulary on a 16-unit grid: disc, ring, interchange ring, cross, half disc. */
const GLYPHS: Record<Outcome, ReactElement> = {
  done: <circle cx="8" cy="8" r="4" fill="currentColor" />,
  running: <circle cx="8" cy="8" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" />,
  waiting: <circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" strokeWidth="2.5" />,
  error: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />,
  interrupted: (
    <>
      <circle cx="8" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4a4 4 0 0 0 0 8z" fill="currentColor" />
    </>
  ),
};

function ink(outcome: Outcome, unseen: boolean): string {
  if (outcome === 'error') return 'var(--scarlet)';
  if (outcome === 'running') return 'var(--cobalt)';
  if (outcome === 'waiting' || unseen) return 'var(--amber)';
  return 'var(--text-3)';
}

/** A station mark for use outside the Line: dividers and the "since you left" list. Decorative; pair it with words. */
export function StationGlyph({ outcome, unseen = false, size = 16 }: StationGlyphProps) {
  return (
    <svg
      className="ses-station-glyph"
      data-glyph={outcome}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      style={{ color: ink(outcome, unseen) }}
      aria-hidden="true"
    >
      {GLYPHS[outcome]}
    </svg>
  );
}

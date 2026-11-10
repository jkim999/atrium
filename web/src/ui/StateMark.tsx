import type { Attention } from '@shared/schema';
import type { ReactElement } from 'react';
import './ui.css';

/** Group order on the Network. */
export const ATTENTION_ORDER: readonly Attention[] = ['needs_you', 'failed', 'working', 'ready', 'quiet'];

export type StateShape = 'ring' | 'cross' | 'pulse' | 'disc' | 'tick';

const INKS: Record<Attention, string> = {
  needs_you: 'var(--amber)',
  failed: 'var(--scarlet)',
  working: 'var(--cobalt)',
  ready: 'var(--green)',
  quiet: 'var(--grey)',
};

const SHAPES: Record<Attention, StateShape> = {
  needs_you: 'ring',
  failed: 'cross',
  working: 'pulse',
  ready: 'disc',
  quiet: 'tick',
};

const LABELS: Record<Attention, string> = {
  needs_you: 'Needs you',
  failed: 'Failed',
  working: 'Working',
  ready: 'Ready',
  quiet: 'Quiet',
};

/** The ink for a state, as a CSS value usable in `color`, `stroke` or `fill`. */
export function attentionColor(a: Attention): string {
  return INKS[a];
}

export function attentionShape(a: Attention): StateShape {
  return SHAPES[a];
}

/** The owner-facing name of a state; also the Network's group heading. */
export function attentionLabel(a: Attention): string {
  return LABELS[a];
}

/* Drawn on a 16-unit grid with the line weight of the diagram. */
const GLYPHS: Record<StateShape, ReactElement> = {
  ring: <circle cx="8" cy="8" r="4.75" fill="none" stroke="currentColor" strokeWidth="2.5" />,
  cross: <path d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />,
  pulse: (
    <>
      <circle cx="8" cy="8" r="3" fill="currentColor" />
      <circle className="state-mark__halo" cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </>
  ),
  disc: <circle cx="8" cy="8" r="5" fill="currentColor" />,
  tick: <path d="M8 4.5v7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />,
};

export type StateMarkProps = {
  attention: Attention;
  /** sm 12px, md 16px (default). */
  size?: 'sm' | 'md';
  /** True when visible text beside the mark already names the state. */
  decorative?: boolean;
  className?: string;
};

const SIZES = { sm: 12, md: 16 } as const;

/**
 * The state of a session as ink plus shape: ring (needs you), cross (failed),
 * disc in a pulsing halo (working), disc (ready), tick (quiet).
 */
export function StateMark({ attention, size = 'md', decorative = false, className }: StateMarkProps) {
  const shape = SHAPES[attention];
  const px = SIZES[size];
  const a11y = decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': LABELS[attention] };
  return (
    <svg
      {...a11y}
      className={['state-mark', className].filter(Boolean).join(' ')}
      data-shape={shape}
      data-attention={attention}
      width={px}
      height={px}
      viewBox="0 0 16 16"
      style={{ color: INKS[attention] }}
    >
      {GLYPHS[shape]}
    </svg>
  );
}

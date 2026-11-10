import { render, screen } from '@testing-library/react';
import type { Attention } from '@shared/schema';
import { describe, expect, it } from 'vitest';
import { ATTENTION_ORDER, StateMark, attentionColor, attentionLabel } from './StateMark';

describe('StateMark', () => {
  it('maps each attention to its ink', () => {
    const inks: Record<Attention, string> = {
      needs_you: 'var(--amber)', failed: 'var(--scarlet)', working: 'var(--cobalt)',
      ready: 'var(--green)', quiet: 'var(--grey)',
    };
    for (const a of ATTENTION_ORDER) expect(attentionColor(a)).toBe(inks[a]);
  });

  it('renders a distinct data-shape per attention', () => {
    const shapes = ATTENTION_ORDER.map((attention) => {
      const { container, unmount } = render(<StateMark attention={attention} />);
      const shape = container.querySelector('[data-shape]')?.getAttribute('data-shape');
      unmount();
      return shape;
    });
    expect(shapes).toEqual(['ring', 'cross', 'pulse', 'disc', 'tick']);
    expect(new Set(shapes).size).toBe(5);
  });

  it('names the state for assistive tech, or hides when decorative', () => {
    const { rerender } = render(<StateMark attention="needs_you" />);
    expect(screen.getByRole('img', { name: 'Needs you' })).toBeInTheDocument();
    rerender(<StateMark attention="needs_you" decorative />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(attentionLabel('working')).toBe('Working');
  });
});

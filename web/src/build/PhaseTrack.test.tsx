import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SessionRow } from '../network/SessionRow';
import { makeEntry } from '../test-fixtures';
import { PhaseMark, PhaseTrack, phaseSentence } from './PhaseTrack';
import { makeEntryBuild, phases } from './fixtures';

const segments = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('.ptrack__segment')].map((el) => el.dataset.state);

describe('phaseSentence', () => {
  it('says where the build stands in a word or two', () => {
    expect(phaseSentence(makeEntryBuild())).toBe('Implement');
    expect(phaseSentence(makeEntryBuild({ reviewing: true }))).toBe('Implement · review running');
    expect(phaseSentence(makeEntryBuild({ active: 'review', openFindings: 3 }))).toBe('Review · 3 to triage');
    expect(phaseSentence(makeEntryBuild({ active: null }))).toBe('Reviewed');
    expect(phaseSentence(makeEntryBuild({ closed: true }))).toBe('Done');
  });
});

describe('PhaseTrack', () => {
  it('draws a segment per phase in its state, and no stations', () => {
    const { container } = render(<PhaseTrack phases={phases()} needsOwner={false} size="mark" />);
    expect(segments(container)).toEqual(['done', 'done', 'skipped', 'active', 'ahead']);
    expect(container.querySelector('circle, svg')).toBeNull();
    expect(container.querySelector('[data-needs-owner]')).toBeNull();
    expect(container.querySelector('.phase-track')).toHaveAttribute('aria-hidden', 'true');
  });

  it('marks the review as the owner\'s only while it is the active phase', () => {
    const waiting = render(<PhaseTrack phases={phases({ implement: 'done', review: 'active' })} needsOwner size="mark" />);
    expect(waiting.container.querySelectorAll('[data-needs-owner]')).toHaveLength(1);
    waiting.unmount();
    const settled = render(<PhaseTrack phases={phases({ implement: 'done', review: 'done' })} needsOwner size="mark" />);
    expect(settled.container.querySelector('[data-needs-owner]')).toBeNull();
  });

  it('names each phase and its state, and leads only where a phase began somewhere', async () => {
    const onPhase = vi.fn();
    render(<PhaseTrack phases={phases()} needsOwner={false} size="full" reachable={new Set(['spec'])} onPhase={onPhase} />);
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Explore, done', 'Spec, done', 'Plan, skipped', 'Implement, in progress', 'Review, not started']);
    await userEvent.click(screen.getByRole('button', { name: 'Spec, done' }));
    await userEvent.click(screen.getByRole('button', { name: 'Plan, skipped' }));
    expect(onPhase.mock.calls).toEqual([['spec']]);
    expect(screen.getByRole('button', { name: 'Plan, skipped' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('draws nothing in on first render or on a later render where no phase finished', () => {
    const view = render(<PhaseTrack phases={phases()} needsOwner={false} size="mark" />);
    expect(view.container.querySelector('[data-drawn]')).toBeNull();
    view.rerender(<PhaseTrack phases={phases()} needsOwner size="mark" />);
    expect(view.container.querySelector('[data-drawn]')).toBeNull();
  });
});

describe('PhaseMark', () => {
  it('reads as a sentence and shows the phase as a word', () => {
    render(<PhaseMark build={makeEntryBuild({ active: 'review', openFindings: 2, phases: phases({ implement: 'done', review: 'active' }) })} />);
    expect(screen.getByText('Review · 2 to triage')).toBeInTheDocument();
    expect(screen.getByText('Build: Rate limits. Review, 2 to triage.')).toHaveClass('visually-hidden');
  });

  it('is on the row of a session in a build and not on any other', () => {
    const row = (entry: ReturnType<typeof makeEntry>) => render(
      <MemoryRouter><ul><SessionRow entry={entry} active onActive={() => undefined} /></ul></MemoryRouter>,
    );
    const plain = row(makeEntry({ title: 'Plain' }));
    expect(plain.container.querySelector('[data-phase-mark]')).toBeNull();
    plain.unmount();
    const built = row(makeEntry({ title: 'Built', build: makeEntryBuild() }));
    const mark = built.container.querySelector('[data-phase-mark]');
    expect(mark).not.toBeNull();
    expect(mark?.closest('.session-row__meta')).not.toBeNull();
  });
});

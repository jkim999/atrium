import type { Outcome, Station, StationKind, StationMark } from '@shared/schema';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Line } from './Line';

function marks(count: number, unseen = 0, first = 0): StationMark[] {
  return Array.from({ length: count }, (_, i) => ({
    uuid: `u${first + i}`,
    index: first + i,
    outcome: 'done' as Outcome,
    seen: i < count - unseen,
    kind: 'prompt' as StationKind,
  }));
}

function station(mark: StationMark, label: string): Station {
  return {
    ...mark,
    at: 1_000,
    prompt: `${label} — the full prompt`,
    label,
    activity: { edits: 3, reads: 0, commands: 2, searches: 0, agents: 0, errors: 1 },
    toolCalls: 5,
    files: [],
    replyExcerpt: '',
  };
}

const stationButtons = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-station]')];

describe('Line', () => {
  afterEach(() => vi.useRealTimers());

  it('collapses older stations into a count at the origin', () => {
    const { container } = render(<Line marks={marks(12, 0, 8)} total={20} attention="quiet" size="row" />);
    expect(screen.getByText('+8')).toBeTruthy();
    expect(stationButtons(container)).toHaveLength(12);
    expect(container.querySelector('[data-origin-cap]')).toBeTruthy();
  });

  it('shows no count when every station is drawn', () => {
    render(<Line marks={marks(4)} total={4} attention="quiet" size="row" />);
    expect(screen.queryByText(/^\+/)).toBeNull();
  });

  it('draws only the last twelve marks in a row', () => {
    const { container } = render(<Line marks={marks(15)} total={15} attention="quiet" size="row" />);
    const buttons = stationButtons(container);
    expect(buttons).toHaveLength(12);
    expect(buttons[0]?.dataset.station).toBe('u3');
    expect(screen.getByText('+3')).toBeTruthy();
  });

  it('draws every mark at full size', () => {
    const { container } = render(<Line marks={marks(15)} total={15} attention="quiet" size="full" />);
    expect(stationButtons(container)).toHaveLength(15);
  });

  it('marks the unseen stations and puts the seen marker before the first', () => {
    const { container } = render(<Line marks={marks(12, 5)} total={12} attention="ready" size="row" />);
    const unseen = [...container.querySelectorAll<HTMLElement>('[data-station][data-unseen="true"]')];
    expect(unseen).toHaveLength(5);
    expect(unseen[0]?.dataset.station).toBe('u7');

    const marker = screen.getByLabelText('You left here');
    const order = marker.compareDocumentPosition(unseen[0] as HTMLElement);
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const lastSeen = container.querySelector('[data-station="u6"]') as HTMLElement;
    expect(lastSeen.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(container.querySelectorAll('[data-seen-notch]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-segment][data-unseen="true"]')).toHaveLength(5);
  });

  it('draws no marker and no unseen ink when everything has been seen', () => {
    const { container } = render(<Line marks={marks(6)} total={6} attention="quiet" size="row" />);
    expect(screen.queryByLabelText('You left here')).toBeNull();
    expect(container.querySelector('[data-seen-notch]')).toBeNull();
    expect(container.querySelector('[data-unseen]')).toBeNull();
  });

  it('draws only a terminus cap for a session with no stations', () => {
    const { container } = render(<Line marks={[]} total={0} attention="quiet" size="row" />);
    expect(container.querySelector('[data-origin-cap]')).toBeTruthy();
    expect(stationButtons(container)).toHaveLength(0);
    expect(container.querySelector('[data-segment]')).toBeNull();
  });

  it('gives each outcome and kind its own glyph', () => {
    const base = marks(7);
    const outcomes: Outcome[] = ['done', 'running', 'waiting', 'error', 'interrupted', 'done', 'done'];
    const kinds: StationKind[] = ['prompt', 'prompt', 'prompt', 'prompt', 'prompt', 'command', 'canvas'];
    const mixed = base.map((m, i) => ({ ...m, outcome: outcomes[i] as Outcome, kind: kinds[i] as StationKind }));
    // One more plain station so the terminal override does not apply to any of the seven.
    const all = [...mixed, { ...base[0], uuid: 'last', index: 7 } as StationMark];
    const { container } = render(<Line marks={all} total={8} attention="quiet" size="full" />);
    const glyphs = stationButtons(container).slice(0, 7).map((b) => b.dataset.glyph);
    expect(glyphs).toEqual(['disc', 'ring', 'interchange', 'cross', 'half', 'square', 'diamond']);
    expect(new Set(glyphs).size).toBe(7);
    // The same glyph names address the drawn shapes.
    expect(container.querySelector('svg [data-station-glyph="u2"]')?.getAttribute('data-glyph')).toBe('interchange');
  });

  it('shows the session state on the terminal station', () => {
    const { container, rerender } = render(<Line marks={marks(3)} total={3} attention="needs_you" size="row" />);
    expect(stationButtons(container)[2]?.dataset.glyph).toBe('interchange');
    rerender(<Line marks={marks(3)} total={3} attention="failed" size="row" />);
    expect(stationButtons(container)[2]?.dataset.glyph).toBe('cross');
    rerender(<Line marks={marks(3)} total={3} attention="working" size="row" />);
    expect(stationButtons(container)[2]?.dataset.glyph).toBe('ring');
    expect(stationButtons(container)[1]?.dataset.glyph).toBe('disc');
  });

  it('labels each station button with its turn, label and outcome', () => {
    const m = marks(3);
    const stations = m.map((mark, i) => station(mark, ['Read the spec', 'Write the parser', 'Fix the tests'][i] as string));
    render(<Line marks={m} total={3} attention="quiet" size="full" stations={stations} />);
    expect(screen.getByRole('button', { name: 'Turn 2: Write the parser, done' })).toBeTruthy();
    expect(screen.getByText('Fix the tests')).toBeTruthy();
  });

  it('labels a station without details by turn and outcome', () => {
    render(<Line marks={marks(2, 0, 4)} total={6} attention="quiet" size="row" />);
    expect(screen.getByRole('button', { name: 'Turn 6, done' })).toBeTruthy();
  });

  it('reports the clicked station', () => {
    const onStation = vi.fn();
    render(<Line marks={marks(3)} total={3} attention="quiet" size="row" onStation={onStation} />);
    fireEvent.click(screen.getByRole('button', { name: 'Turn 2, done' }));
    expect(onStation).toHaveBeenCalledWith('u1');
  });

  it('shows elapsed time and tool count beside a running station', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-10T12:00:00Z'));
    const m = marks(2).map((mark, i) => (i === 1 ? { ...mark, outcome: 'running' as Outcome } : mark));
    render(
      <Line marks={m} total={2} attention="working" size="row" running={{ startedAt: Date.now() - 65_000, toolCalls: 3 }} />,
    );
    expect(screen.getByText('1:05')).toBeTruthy();
    expect(document.querySelector('[data-readout]')?.textContent).toBe('1:05 · 3 tools');
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByText('1:07')).toBeTruthy();
  });

  it('marks the station being read', () => {
    const { container } = render(<Line marks={marks(4)} total={4} attention="quiet" size="full" activeUuid="u1" />);
    const active = container.querySelector('[data-station="u1"]') as HTMLElement;
    expect(active.getAttribute('aria-current')).toBe('step');
    expect(active.dataset.active).toBe('true');
    expect(container.querySelectorAll('[data-active-ring]')).toHaveLength(1);
    expect(active.tabIndex).toBe(0);
    expect((container.querySelector('[data-station="u3"]') as HTMLElement).tabIndex).toBe(-1);
  });

  it('moves between stations with the arrow keys', () => {
    const { container } = render(<Line marks={marks(4)} total={4} attention="quiet" size="full" />);
    const buttons = stationButtons(container);
    buttons[3]?.focus();
    fireEvent.keyDown(buttons[3] as HTMLElement, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(buttons[2]);
    fireEvent.keyDown(buttons[2] as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(buttons[0]);
  });

  it('shows a tip with the label, prompt and activity while a station has focus', () => {
    const m = marks(2);
    const stations = m.map((mark, i) => station(mark, ['Read the spec', 'Write the parser'][i] as string));
    const { container } = render(<Line marks={m} total={2} attention="quiet" size="row" stations={stations} />);
    const button = stationButtons(container)[1] as HTMLElement;
    fireEvent.focus(button);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('Write the parser');
    expect(tip.textContent).toContain('the full prompt');
    expect(tip.textContent).toContain('3 edits');
    expect(tip.textContent).toContain('1 error');
    expect(button.getAttribute('aria-describedby')).toBe(tip.id);
    fireEvent.blur(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('starts scrolled to the last station at full size', () => {
    const scrollWidth = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
    const { container } = render(<Line marks={marks(20)} total={20} attention="quiet" size="full" />);
    expect((container.querySelector('[data-line-scroll]') as HTMLElement).scrollLeft).toBe(900);
    scrollWidth.mockRestore();
  });
});

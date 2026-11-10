import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Line } from '../network/Line';
import { motionAllowed, useLingering, usePresence, useReducedMotion } from './motion';
import { Popover } from './Popover';

/** jsdom has no matchMedia; a test that wants motion (or its reduced form) installs one. */
export function mockMotionPreference(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') ? reduce : !reduce,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('motion preference', () => {
  it('counts an environment that cannot say as reduced, so nothing waits on an animation there', () => {
    expect(motionAllowed()).toBe(false);
    expect(renderHook(() => useReducedMotion()).result.current).toBe(true);
  });

  it('follows prefers-reduced-motion', () => {
    mockMotionPreference(true);
    expect(motionAllowed()).toBe(false);
    mockMotionPreference(false);
    expect(motionAllowed()).toBe(true);
    expect(renderHook(() => useReducedMotion()).result.current).toBe(false);
  });
});

describe('usePresence', () => {
  beforeEach(() => vi.useFakeTimers());

  it('keeps a closed element present until its exit has run', () => {
    mockMotionPreference(false);
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 100), { initialProps: { open: true } });
    expect(result.current).toEqual({ present: true, closing: false });

    rerender({ open: false });
    expect(result.current).toEqual({ present: true, closing: true });
    act(() => void vi.advanceTimersByTime(99));
    expect(result.current.present).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toEqual({ present: false, closing: false });
  });

  it('reverses when reopened during the exit', () => {
    mockMotionPreference(false);
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 100), { initialProps: { open: true } });
    rerender({ open: false });
    act(() => void vi.advanceTimersByTime(40));
    rerender({ open: true });
    expect(result.current).toEqual({ present: true, closing: false });
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current).toEqual({ present: true, closing: false });
  });

  it('leaves at once under reduced motion', () => {
    mockMotionPreference(true);
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 100), { initialProps: { open: true } });
    rerender({ open: false });
    expect(result.current).toEqual({ present: false, closing: false });
  });
});

describe('useLingering', () => {
  beforeEach(() => vi.useFakeTimers());
  const node = (id: string) => ({ id });

  it('keeps a removed node mounted until its exit completes', () => {
    mockMotionPreference(false);
    const { result, rerender } = renderHook(({ items }) => useLingering(items, true, 120), {
      initialProps: { items: [node('a'), node('b'), node('c')] },
    });
    expect(result.current).toEqual([]);

    rerender({ items: [node('a'), node('c')] });
    expect(result.current.map((n) => n.id)).toEqual(['b']);
    act(() => void vi.advanceTimersByTime(119));
    expect(result.current.map((n) => n.id)).toEqual(['b']);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toEqual([]);
  });

  it('drops the ghost of a node that comes back, and keeps none when lingering is off or motion is reduced', () => {
    mockMotionPreference(false);
    const { result, rerender } = renderHook(({ items, on }) => useLingering(items, on, 120), {
      initialProps: { items: [node('a'), node('b')], on: true },
    });
    rerender({ items: [node('a')], on: true });
    rerender({ items: [node('a'), node('b')], on: true });
    expect(result.current).toEqual([]);
    rerender({ items: [node('a')], on: false });
    expect(result.current).toEqual([]);

    mockMotionPreference(true);
    rerender({ items: [node('a'), node('b')], on: true });
    rerender({ items: [node('b')], on: true });
    expect(result.current).toEqual([]);
  });
});

describe('Line under reduced motion', () => {
  const marks = [0, 1, 2].map((index) => ({
    uuid: `u${index}`, index, outcome: 'done' as const, seen: index < 2, kind: 'prompt' as const,
  }));

  it('says so and draws no moving parts when a station arrives or the session is read', () => {
    mockMotionPreference(true);
    const { container, rerender } = render(<Line marks={marks} total={3} attention="ready" size="row" />);
    expect(container.querySelector('[data-line]')?.getAttribute('data-motion')).toBe('reduced');

    const seen = marks.map((mark) => ({ ...mark, seen: true }));
    const next = { uuid: 'u3', index: 3, outcome: 'done' as const, seen: true, kind: 'prompt' as const };
    rerender(<Line marks={[...seen, next]} total={4} attention="ready" size="row" />);
    expect(container.querySelector('[data-sweep], [data-arriving], [data-resolving]')).toBeNull();
  });

  it('sweeps the amber away and draws a new station in when motion is allowed', () => {
    vi.useFakeTimers();
    mockMotionPreference(false);
    const { container, rerender } = render(<Line marks={marks} total={3} attention="ready" size="row" />);
    expect(container.querySelector('[data-line]')?.getAttribute('data-motion')).toBe('full');
    expect(container.querySelector('[data-sweep], [data-arriving]')).toBeNull(); // nothing on first sight

    const seen = marks.map((mark) => ({ ...mark, seen: true }));
    rerender(<Line marks={seen} total={3} attention="ready" size="row" />);
    expect(container.querySelector('[data-sweep]')).not.toBeNull();

    const next = { uuid: 'u3', index: 3, outcome: 'running' as const, seen: true, kind: 'prompt' as const };
    rerender(<Line marks={[...seen, next]} total={4} attention="working" size="row" />);
    expect(container.querySelector('[data-station-glyph="u3"][data-arriving]')).not.toBeNull();

    // Once it has arrived, finishing is a change of its own: the ring dissolves into the disc.
    act(() => void vi.advanceTimersByTime(700));
    expect(container.querySelector('[data-arriving]')).toBeNull();
    const done = { ...next, outcome: 'done' as const };
    rerender(<Line marks={[...seen, done]} total={4} attention="ready" size="row" />);
    expect(container.querySelector('[data-station-glyph="u3"] [data-resolving="ring"]')).not.toBeNull();
  });
});

describe('a station that arrives and is read at once', () => {
  const mark = (index: number, seen: boolean) => ({ uuid: `u${index}`, index, outcome: 'done' as const, seen, kind: 'prompt' as const });

  it('settles in the seen colour without a sweep, and is not dissolved from one glyph to another', () => {
    mockMotionPreference(false);
    const { container, rerender } = render(<Line marks={[mark(0, true)]} total={1} attention="ready" size="row" />);
    rerender(<Line marks={[mark(0, true), mark(1, false)]} total={2} attention="working" size="row" />);
    rerender(<Line marks={[mark(0, true), mark(1, true)]} total={2} attention="ready" size="row" />);
    expect(container.querySelector('[data-station-glyph="u1"][data-arriving]')).not.toBeNull();
    expect(container.querySelector('[data-sweep]')).toBeNull();
    expect(container.querySelector('[data-station-glyph="u1"] [data-resolving]')).toBeNull();
  });

  it('a remembered line picks up from the one it replaces, so a row that changes group still shows the change', () => {
    mockMotionPreference(false);
    const first = render(<Line memory="row:a" marks={[mark(0, true), mark(1, false)]} total={2} attention="ready" size="row" />);
    // The row is remounted in another group in the same commit that marks it seen.
    const second = render(<Line memory="row:a" marks={[mark(0, true), mark(1, true)]} total={2} attention="quiet" size="row" />);
    first.unmount();
    expect(second.container.querySelector('[data-sweep]')).not.toBeNull();
    second.unmount();
    // With the old line long gone there is nothing to pick up from: an ordinary first sight.
    const later = render(<Line memory="row:a" marks={[mark(0, true), mark(1, true)]} total={2} attention="quiet" size="row" />);
    expect(later.container.querySelector('[data-sweep], [data-arriving], [data-resolving]')).toBeNull();
  });
});

describe('Popover exit', () => {
  beforeEach(() => vi.useFakeTimers());

  function Menu() {
    return (
      <Popover label="Menu" trigger={(props) => <button type="button" {...props}>Open</button>}>
        <button type="button">Item</button>
      </Popover>
    );
  }

  it('stays mounted, out of reach, for its exit and is then removed', () => {
    mockMotionPreference(false);
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const leaving = document.querySelector('.popover');
    expect(leaving?.getAttribute('data-closing')).toBe('true');
    expect(leaving?.getAttribute('aria-hidden')).toBe('true');
    expect(leaving?.hasAttribute('inert')).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull(); // role queries no longer find it

    act(() => void vi.advanceTimersByTime(100));
    expect(document.querySelector('.popover')).toBeNull();
  });

  it('reopened during the exit, it is the same panel coming back', () => {
    mockMotionPreference(false);
    render(<Menu />);
    const trigger = screen.getByRole('button', { name: 'Open' });
    fireEvent.click(trigger);
    const panel = document.querySelector('.popover');
    fireEvent.click(trigger);
    act(() => void vi.advanceTimersByTime(40));
    fireEvent.click(trigger);
    expect(document.querySelector('.popover')).toBe(panel);
    expect(panel?.hasAttribute('data-closing')).toBe(false);
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBe(panel);
  });

  it('is removed at once under reduced motion', () => {
    mockMotionPreference(true);
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(document.querySelector('.popover')).toBeNull();
  });
});

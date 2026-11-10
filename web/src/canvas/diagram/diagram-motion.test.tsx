import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Visual } from '@shared/schema';
import { canvasFor, resetCanvasForTests } from '../../state/canvas';
import { diagramVisual } from '../test-visuals';
import { useDiagramMotion } from './diagram-motion';

function allowMotion(allowed: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: !allowed, media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
}

type Props = { laid: object | undefined; chosen: boolean };
const agent = { id: 'v1', origin: 'agent' as const };
const run = (initial: Props, visual = agent) =>
  renderHook(({ laid, chosen }: Props) => useDiagramMotion(laid, chosen, visual), { initialProps: initial });

describe('useDiagramMotion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetCanvasForTests();
    allowMotion(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is still on first sight, through the layout arriving and the first pick of a direction', () => {
    const lr = {};
    const tb = {};
    const { result, rerender } = run({ laid: undefined, chosen: false });
    rerender({ laid: lr, chosen: false });
    expect(result.current).toBeUndefined();
    rerender({ laid: tb, chosen: true });
    expect(result.current).toBeUndefined();
  });

  it('glides when a layout the owner was looking at gives way to another, for one move only', () => {
    const { result, rerender } = run({ laid: {}, chosen: true });
    rerender({ laid: {}, chosen: true });
    expect(result.current).toBe('glide');
    act(() => void vi.advanceTimersByTime(1000));
    expect(result.current).toBeUndefined();
  });

  it('shows a drawing that has just arrived from Claude entering, without travel', () => {
    const visual = { ...diagramVisual(), id: 'v1', origin: 'agent' } as Visual;
    canvasFor('s1').apply({ type: 'visual.changed', sessionId: 's1', visual });
    const { result, rerender } = run({ laid: undefined, chosen: false });
    rerender({ laid: {}, chosen: false });
    expect(result.current).toBe('enter');
    rerender({ laid: {}, chosen: true }); // the direction is picked a moment later: still the arrival
    expect(result.current).toBe('enter');
  });

  it('does nothing under reduced motion', () => {
    allowMotion(false);
    const { result, rerender } = run({ laid: {}, chosen: true });
    rerender({ laid: {}, chosen: true });
    expect(result.current).toBeUndefined();
  });
});

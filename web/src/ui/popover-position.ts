export type Placement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end' | 'right-start' | 'left-start';
export type AnchorRect = { left: number; top: number; width: number; height: number };
export type Size = { width: number; height: number };
export type Placed = { left: number; top: number; placement: Placement };

/** Space between anchor and panel. */
export const POPOVER_GAP = 6;
/** Minimum distance from the viewport edge. */
export const POPOVER_MARGIN = 8;

const OPPOSITE: Record<Placement, Placement> = {
  'bottom-start': 'top-start',
  'bottom-end': 'top-end',
  'top-start': 'bottom-start',
  'top-end': 'bottom-end',
  'right-start': 'left-start',
  'left-start': 'right-start',
};

function rawPosition(anchor: AnchorRect, size: Size, placement: Placement): { left: number; top: number } {
  const [side, align] = placement.split('-') as [string, string];
  const right = anchor.left + anchor.width;
  const bottom = anchor.top + anchor.height;
  if (side === 'bottom' || side === 'top') {
    return {
      left: align === 'end' ? right - size.width : anchor.left,
      top: side === 'bottom' ? bottom + POPOVER_GAP : anchor.top - size.height - POPOVER_GAP,
    };
  }
  return {
    left: side === 'right' ? right + POPOVER_GAP : anchor.left - size.width - POPOVER_GAP,
    top: anchor.top,
  };
}

function fitsMainAxis(pos: { left: number; top: number }, size: Size, viewport: Size, placement: Placement): boolean {
  if (placement.startsWith('bottom')) return pos.top + size.height <= viewport.height - POPOVER_MARGIN;
  if (placement.startsWith('top')) return pos.top >= POPOVER_MARGIN;
  if (placement.startsWith('right')) return pos.left + size.width <= viewport.width - POPOVER_MARGIN;
  return pos.left >= POPOVER_MARGIN;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));

/**
 * Where a panel of `size` goes beside `anchor`: the asked side if it fits, the
 * opposite side if only that fits, and always inside the viewport.
 */
export function placePopover(anchor: AnchorRect, size: Size, viewport: Size, placement: Placement): Placed {
  const preferred = rawPosition(anchor, size, placement);
  const flipped = rawPosition(anchor, size, OPPOSITE[placement]);
  const useFlip = !fitsMainAxis(preferred, size, viewport, placement)
    && fitsMainAxis(flipped, size, viewport, OPPOSITE[placement]);
  const chosen = useFlip ? flipped : preferred;
  return {
    left: clamp(chosen.left, POPOVER_MARGIN, viewport.width - size.width - POPOVER_MARGIN),
    top: clamp(chosen.top, POPOVER_MARGIN, viewport.height - size.height - POPOVER_MARGIN),
    placement: useFlip ? OPPOSITE[placement] : placement,
  };
}

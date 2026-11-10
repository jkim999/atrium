import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Popover } from './Popover';
import { placePopover } from './popover-position';

function Harness({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  return (
    <div style={{ overflow: 'hidden' }} data-testid="clipper">
      <Popover
        label="Filter sessions"
        onOpenChange={onOpenChange}
        trigger={(props) => <button type="button" {...props}>Filter</button>}
      >
        <button type="button">Programmatic</button>
      </Popover>
      <button type="button">Elsewhere</button>
    </div>
  );
}

describe('Popover', () => {
  it('opens from its trigger into a fixed layer outside any scrolling ancestor', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Filter' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Filter sessions' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger.getAttribute('aria-controls')).toBe(dialog.id);
    expect(screen.getByTestId('clipper').contains(dialog)).toBe(false);
    expect(dialog.style.position).toBe('fixed');
    expect(screen.getByRole('button', { name: 'Programmatic' })).toHaveFocus();
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);
    const trigger = screen.getByRole('button', { name: 'Filter' });
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('closes on an outside press but not on a press inside', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
    await userEvent.click(screen.getByRole('button', { name: 'Programmatic' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('toggles closed from its trigger', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Filter' });
    await userEvent.click(trigger);
    await userEvent.click(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can be controlled and anchored to a rectangle', async () => {
    const onOpenChange = vi.fn();
    render(
      <Popover label="Node detail" open onOpenChange={onOpenChange} anchor={{ left: 100, top: 100, width: 40, height: 20 }}>
        {(close) => <button type="button" onClick={close}>Done</button>}
      </Popover>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('placePopover', () => {
  const viewport = { width: 1000, height: 800 };
  const size = { width: 200, height: 100 };

  it('places below the anchor, start-aligned, with the gap', () => {
    const anchor = { left: 100, top: 100, width: 80, height: 30 };
    expect(placePopover(anchor, size, viewport, 'bottom-start')).toMatchObject({ left: 100, top: 136, placement: 'bottom-start' });
    expect(placePopover(anchor, size, viewport, 'bottom-end')).toMatchObject({ left: 8, top: 136 });
  });

  it('flips to the other side when there is no room', () => {
    const low = { left: 100, top: 760, width: 80, height: 30 };
    expect(placePopover(low, size, viewport, 'bottom-start')).toMatchObject({ top: 654, placement: 'top-start' });
    const farRight = { left: 900, top: 100, width: 80, height: 30 };
    expect(placePopover(farRight, size, viewport, 'right-start')).toMatchObject({ left: 694, placement: 'left-start' });
  });

  it('never leaves the viewport', () => {
    const corner = { left: 990, top: 100, width: 8, height: 8 };
    const placed = placePopover(corner, size, viewport, 'bottom-start');
    expect(placed.left).toBe(1000 - 200 - 8);
  });
});

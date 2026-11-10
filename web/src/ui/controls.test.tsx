import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Banner } from './Banner';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { Kbd } from './Kbd';
import { Skeleton } from './Skeleton';
import { TabPanel, Tabs } from './Tabs';

describe('Button', () => {
  it('defaults to a non-submitting outline button', () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('data-variant', 'outline');
    expect(button).toHaveAttribute('data-size', 'md');
  });

  it('while loading stays focusable, announces busy and ignores clicks', async () => {
    const onClick = vi.fn();
    render(<Button variant="primary" loading onClick={onClick}>Send to Claude</Button>);
    const button = screen.getByRole('button', { name: 'Send to Claude' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('does not fire when disabled', async () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Discard</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('IconButton', () => {
  it('is named by its label and reports a pressed state', () => {
    render(<IconButton label="Filter" pressed><svg /></IconButton>);
    const button = screen.getByRole('button', { name: 'Filter' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAttribute('title', 'Filter');
  });
});

function TabsHarness() {
  const [value, setValue] = useState('brief');
  return (
    <>
      <Tabs
        id="side"
        label="Side panel"
        value={value}
        onChange={setValue}
        tabs={[
          { id: 'brief', label: 'Brief' },
          { id: 'canvas', label: 'Canvas' },
          { id: 'off', label: 'Off', disabled: true },
          { id: 'files', label: 'Files' },
        ]}
      />
      <TabPanel tabsId="side" id="brief" active={value === 'brief'}>Brief body</TabPanel>
      <TabPanel tabsId="side" id="canvas" active={value === 'canvas'}>Canvas body</TabPanel>
    </>
  );
}

describe('Tabs', () => {
  it('follows the ARIA tabs pattern', () => {
    render(<TabsHarness />);
    expect(screen.getByRole('tablist', { name: 'Side panel' })).toBeInTheDocument();
    const brief = screen.getByRole('tab', { name: 'Brief' });
    expect(brief).toHaveAttribute('aria-selected', 'true');
    expect(brief).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: 'Canvas' })).toHaveAttribute('tabindex', '-1');
    const panel = screen.getByRole('tabpanel', { name: 'Brief' });
    expect(panel).toHaveTextContent('Brief body');
    expect(brief.getAttribute('aria-controls')).toBe(panel.id);
    expect(screen.queryByText('Canvas body')).toBeNull();
  });

  it('moves with arrow keys, wraps, skips disabled tabs, and honours Home and End', async () => {
    const user = userEvent.setup();
    render(<TabsHarness />);
    await user.click(screen.getByRole('tab', { name: 'Brief' }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Canvas' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Canvas' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Canvas body')).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Brief' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'Brief' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveFocus();
  });
});

describe('Banner, Kbd, Skeleton', () => {
  it('Banner announces its message and runs its action', async () => {
    const onClick = vi.fn();
    render(<Banner tone="error" action={{ label: 'Retry', onClick }}>Can't reach Atrium's server.</Banner>);
    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach Atrium's server.");
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('Banner is a polite status for non-errors', () => {
    render(<Banner tone="info">Reconnected.</Banner>);
    expect(screen.getByRole('status')).toHaveTextContent('Reconnected.');
  });

  it('Kbd renders a kbd element', () => {
    const { container } = render(<Kbd>⌘K</Kbd>);
    expect(container.querySelector('kbd')).toHaveTextContent('⌘K');
  });

  it('Skeleton is hidden from assistive tech and takes its size', () => {
    const { container } = render(<Skeleton width={120} height={12} />);
    const el = container.firstElementChild as HTMLElement;
    expect(el).toHaveAttribute('aria-hidden', 'true');
    expect(el.style.width).toBe('120px');
    expect(el.style.height).toBe('12px');
  });
});

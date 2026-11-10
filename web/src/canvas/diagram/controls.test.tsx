import { ReactFlowProvider } from '@xyflow/react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DiagramControls } from './DiagramControls';

describe('DiagramControls', () => {
  it('offers "Show all" only when part of the diagram lies off the stage', async () => {
    const onShowAll = vi.fn();
    const { rerender } = render(
      <ReactFlowProvider><DiagramControls onFit={() => {}} onZoom={() => {}} /></ReactFlowProvider>,
    );
    expect(screen.getByRole('button', { name: 'Fit diagram to view' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
    rerender(<ReactFlowProvider><DiagramControls onFit={() => {}} onZoom={() => {}} onShowAll={onShowAll} /></ReactFlowProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'More off-stage · Show all' }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });
});

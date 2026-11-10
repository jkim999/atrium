import { Panel, useReactFlow } from '@xyflow/react';
import { Minus, Plus, Scan } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';

export type DiagramControlsProps = {
  /** Fit the whole diagram to the stage. */
  onFit: () => void;
  /** The owner changed the zoom by hand, so a later resize must not re-fit. */
  onZoom: () => void;
  /** Set when a readable fit leaves part of the diagram off-stage: shows all of it, smaller. */
  onShowAll?: () => void;
};

/** Zoom and fit, bottom-left of the stage, in the app's own controls. */
export function DiagramControls({ onFit, onZoom, onShowAll }: DiagramControlsProps) {
  const flow = useReactFlow();
  const zoom = (step: () => Promise<boolean>) => () => {
    onZoom();
    void step();
  };
  return (
    <Panel position="bottom-left" className="diagram-controls">
      <IconButton label="Zoom in" size="sm" onClick={zoom(() => flow.zoomIn())}>
        <Plus size={14} aria-hidden="true" />
      </IconButton>
      <IconButton label="Zoom out" size="sm" onClick={zoom(() => flow.zoomOut())}>
        <Minus size={14} aria-hidden="true" />
      </IconButton>
      <IconButton label="Fit diagram to view" size="sm" onClick={onFit}>
        <Scan size={14} aria-hidden="true" />
      </IconButton>
      {onShowAll && (
        <button
          type="button" className="diagram-controls__all"
          title="More of this diagram lies off the stage. Show all of it, smaller." onClick={onShowAll}
        >
          More off-stage · Show all
        </button>
      )}
    </Panel>
  );
}

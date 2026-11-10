import { Panel, useReactFlow } from '@xyflow/react';
import { Minus, Plus, Scan } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { FIT_OPTIONS } from './geometry';

/** Zoom and fit, bottom-left of the stage, in the app's own controls. */
export function DiagramControls() {
  const flow = useReactFlow();
  return (
    <Panel position="bottom-left" className="diagram-controls">
      <IconButton label="Zoom in" size="sm" onClick={() => void flow.zoomIn()}>
        <Plus size={14} aria-hidden="true" />
      </IconButton>
      <IconButton label="Zoom out" size="sm" onClick={() => void flow.zoomOut()}>
        <Minus size={14} aria-hidden="true" />
      </IconButton>
      <IconButton label="Fit diagram to view" size="sm" onClick={() => void flow.fitView(FIT_OPTIONS)}>
        <Scan size={14} aria-hidden="true" />
      </IconButton>
    </Panel>
  );
}

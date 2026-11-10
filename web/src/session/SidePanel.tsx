import { Maximize2, Minimize2, PanelRightClose } from 'lucide-react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { IconButton } from '../ui/IconButton';
import { TabPanel, Tabs } from '../ui/Tabs';
import './panel.css';
import { PANEL_MIN, type PanelState, type PanelTab } from './panel-prefs';

export type SidePanelProps = {
  panel: PanelState;
  brief: ReactNode;
  canvas: ReactNode;
};

const TABS_ID = 'session-panel';
const TABS = [{ id: 'brief', label: 'Brief' }, { id: 'canvas', label: 'Canvas' }];
const KEY_STEP = 24;

/** The panel's left edge: drag it, or focus it and use the arrow keys. */
function Resizer({ panel }: { panel: PanelState }) {
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) panel.setWidth(window.innerWidth - event.clientX);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowLeft' ? KEY_STEP : event.key === 'ArrowRight' ? -KEY_STEP : 0;
    if (step === 0) return;
    event.preventDefault();
    panel.setWidth(panel.width + step);
  };
  return (
    <div
      className="ses-panel__resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side panel"
      aria-valuenow={panel.width}
      aria-valuemin={PANEL_MIN}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
    />
  );
}

/** Brief and Canvas beside the conversation. Stays mounted while hidden so the canvas keeps its state. */
export function SidePanel({ panel, brief, canvas }: SidePanelProps) {
  return (
    <aside className="ses-panel" aria-label="Brief and canvas" hidden={panel.collapsed}>
      {!panel.expanded && <Resizer panel={panel} />}
      <div className="ses-panel__bar">
        <Tabs id={TABS_ID} label="Side panel" tabs={TABS} value={panel.tab} onChange={(id) => panel.setTab(id as PanelTab)} />
        <IconButton
          label={panel.expanded ? 'Return the main area to the conversation' : 'Give the panel the main area'}
          size="sm"
          pressed={panel.expanded}
          onClick={() => panel.setExpanded(!panel.expanded)}
        >
          {panel.expanded ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
        </IconButton>
        <IconButton label="Hide the side panel" size="sm" onClick={() => panel.setCollapsed(true)}>
          <PanelRightClose size={14} aria-hidden="true" />
        </IconButton>
      </div>
      <TabPanel tabsId={TABS_ID} id="brief" active={panel.tab === 'brief'} className="ses-panel__body">{brief}</TabPanel>
      <TabPanel tabsId={TABS_ID} id="canvas" active={panel.tab === 'canvas'} keepMounted className="ses-panel__body ses-panel__body--canvas">
        {canvas}
      </TabPanel>
    </aside>
  );
}

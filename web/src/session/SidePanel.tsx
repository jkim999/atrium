import { Maximize2, Minimize2, PanelRightClose } from 'lucide-react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { IconButton } from '../ui/IconButton';
import { TabPanel, Tabs } from '../ui/Tabs';
import './panel.css';
import type { PanelState, PanelTab } from './panel-prefs';

export type SidePanelProps = {
  panel: PanelState;
  /** Visuals Claude changed that the owner has not looked at; badges the Canvas tab. */
  unviewed: number;
  brief: ReactNode;
  canvas: ReactNode;
};

const TABS_ID = 'session-panel';

/** A count of what is new and the owner's to look at. Amber, like everything unseen. */
export function NewBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="ses-badge num">
      {count}
      <span className="visually-hidden"> new</span>
    </span>
  );
}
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
      aria-valuemin={panel.minWidth}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
    />
  );
}

/** Brief and Canvas beside the conversation. Stays mounted while hidden so the canvas keeps its state. */
export function SidePanel({ panel, unviewed, brief, canvas }: SidePanelProps) {
  const tabs = [
    { id: 'brief', label: 'Brief' },
    { id: 'canvas', label: 'Canvas', badge: <NewBadge count={unviewed} /> },
  ];
  return (
    <aside className="ses-panel" aria-label="Brief and canvas" hidden={panel.collapsed}>
      {!panel.expanded && <Resizer panel={panel} />}
      <div className="ses-panel__bar">
        <Tabs id={TABS_ID} label="Side panel" tabs={tabs} value={panel.tab} onChange={(id) => panel.setTab(id as PanelTab)} />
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

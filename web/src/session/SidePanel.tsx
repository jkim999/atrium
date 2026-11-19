import { Maximize2, Minimize2, PanelRightClose } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';
import { IconButton } from '../ui/IconButton';
import { DUR, EASE_GLIDE, cancel, keyboardInitiated, liveOffset, play } from '../ui/motion';
import { TabPanel, Tabs } from '../ui/Tabs';
import './panel.css';
import type { PanelState, PanelTab } from './panel-prefs';

export type SidePanelProps = {
  panel: PanelState;
  /** Visuals Claude changed that the owner has not looked at; badges the Canvas tab. */
  unviewed: number;
  brief: ReactNode;
  canvas: ReactNode;
  /** The Build tab's content; the tab exists only for a session in a build. */
  build?: ReactNode;
  /** Findings of the build's review that wait on the owner; badges the Build tab. */
  openFindings?: number;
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

const GLIDE_ID = 'panel-glide';

/**
 * The panel's edge travels when the panel is shown or grows: it takes the main
 * area, or widens with its tab (the Canvas is wider than the Brief) — for
 * instance when a drawing arrives and the Canvas is brought forward. The grid
 * has already changed; the panel is drawn from where its edge was and glides
 * to where it is, as one transform. Giving space back is immediate, like
 * hiding: the panel is already its narrower self, so drawing it from the old
 * edge would leave it detached from the window's edge with bare ground beside
 * it. A drag of the resizer is never smoothed, and a shortcut (\, b, c)
 * answers at once.
 */
function usePanelGlide(ref: RefObject<HTMLElement | null>, arrangement: string, hidden: boolean): void {
  const last = useRef<{ arrangement: string; left: number | null }>({ arrangement, left: null });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const was = last.current;
    const carried = liveOffset(el).x;
    const left = hidden ? null : el.getBoundingClientRect().left - carried;
    last.current = { arrangement, left };
    if (was.arrangement === arrangement) return;
    cancel(el, GLIDE_ID);
    if (left === null || keyboardInitiated()) return;
    // From hidden it comes in from the edge of the window by its own width.
    const from = was.left === null ? el.offsetWidth : was.left + carried - left;
    if (from < 1) return; // growing or appearing only
    play(el, [{ transform: `translateX(${from}px)` }, { transform: 'none' }], {
      id: GLIDE_ID, duration: DUR.base, easing: EASE_GLIDE,
    });
  });
}

/** Brief and Canvas beside the conversation. Stays mounted while hidden so the canvas keeps its state. */
export function SidePanel({ panel, unviewed, brief, canvas, build, openFindings = 0 }: SidePanelProps) {
  const ref = useRef<HTMLElement>(null);
  usePanelGlide(ref, `${panel.collapsed}|${panel.expanded}|${panel.tab}`, panel.collapsed);
  const tabs = [
    { id: 'brief', label: 'Brief' },
    { id: 'canvas', label: 'Canvas', badge: <NewBadge count={unviewed} /> },
    ...(build ? [{ id: 'build', label: 'Build', badge: <NewBadge count={openFindings} /> }] : []),
  ];
  // A build that went away (removed, or builds switched off) leaves the Brief in its place.
  const tab: PanelTab = panel.tab === 'build' && !build ? 'brief' : panel.tab;
  return (
    <aside ref={ref} className="ses-panel" aria-label={build ? 'Brief, canvas and build' : 'Brief and canvas'} hidden={panel.collapsed}>
      {!panel.expanded && <Resizer panel={panel} />}
      <div className="ses-panel__bar">
        <Tabs id={TABS_ID} label="Side panel" tabs={tabs} value={tab} onChange={(id) => panel.setTab(id as PanelTab)} />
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
      <TabPanel tabsId={TABS_ID} id="brief" active={tab === 'brief'} className="ses-panel__body">{brief}</TabPanel>
      <TabPanel tabsId={TABS_ID} id="canvas" active={tab === 'canvas'} keepMounted className="ses-panel__body ses-panel__body--canvas">
        {canvas}
      </TabPanel>
      {build && <TabPanel tabsId={TABS_ID} id="build" active={tab === 'build'} className="ses-panel__body">{build}</TabPanel>}
    </aside>
  );
}

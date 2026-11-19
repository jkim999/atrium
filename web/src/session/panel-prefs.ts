/**
 * The side panel's sizes, tab and collapsed state, remembered in
 * `localStorage['atrium.panel']`. Each tab keeps its own width: the Brief is a
 * reading column, the Canvas needs room for a diagram.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const PANEL_KEY = 'atrium.panel';
export const PANEL_MIN = 320;
export const PANEL_DEFAULT = 420;
export const CANVAS_MIN = 420;
/** The Canvas tab's width until the owner drags it: this share of the viewport. */
export const CANVAS_SHARE = 0.52;
/** The conversation never gets narrower than this beside the panel. */
export const MAIN_MIN = 380;
/** Below this the panel takes the conversation's place instead of sitting beside it. */
export const NARROW_QUERY = '(max-width: 860px)';

export type PanelTab = 'brief' | 'canvas' | 'build';
export type PanelPrefs = {
  /** The Brief tab's width. */
  width: number;
  /** The Canvas tab's width; null until the owner sets one. */
  canvasWidth: number | null;
  collapsed: boolean;
  tab: PanelTab;
};

function isNarrow(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches;
}

export function minPanelWidth(tab: PanelTab): number {
  return tab === 'canvas' ? CANVAS_MIN : PANEL_MIN;
}

export function clampPanelWidth(width: number, viewport: number, tab: PanelTab = 'brief'): number {
  const min = minPanelWidth(tab);
  const max = Math.max(min, viewport - MAIN_MIN);
  return Math.round(Math.min(Math.max(width, min), max));
}

/** The width the panel takes for the tab it shows. */
export function panelWidth(prefs: PanelPrefs, viewport: number): number {
  const wanted = prefs.tab === 'canvas' ? (prefs.canvasWidth ?? viewport * CANVAS_SHARE) : prefs.width;
  return clampPanelWidth(wanted, viewport, prefs.tab);
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function readPanelPrefs(): PanelPrefs {
  const fallback: PanelPrefs = { width: PANEL_DEFAULT, canvasWidth: null, collapsed: isNarrow(), tab: 'brief' };
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PANEL_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null) return fallback;
    const { width, canvasWidth, collapsed, tab } = stored as Record<string, unknown>;
    return {
      width: finite(width) ? Math.max(PANEL_MIN, width) : fallback.width,
      canvasWidth: finite(canvasWidth) ? Math.max(CANVAS_MIN, canvasWidth) : null,
      collapsed: isNarrow() ? true : typeof collapsed === 'boolean' ? collapsed : fallback.collapsed,
      tab: tab === 'canvas' ? 'canvas' : 'brief',
    };
  } catch {
    return fallback; // unreadable or blocked storage: the defaults are fine
  }
}

function writePanelPrefs(prefs: PanelPrefs): void {
  try {
    localStorage.setItem(PANEL_KEY, JSON.stringify(prefs));
  } catch {
    // storage blocked: the panel still works for this visit
  }
}

export type PanelState = Omit<PanelPrefs, 'width' | 'canvasWidth'> & {
  /** The width in effect for the current tab. */
  width: number;
  minWidth: number;
  /** The panel has the main area and the conversation is a narrow column. Not remembered. */
  expanded: boolean;
  /** The owner chose a tab (also shows the panel). */
  setTab(tab: PanelTab): void;
  /** The app changed the tab on the owner's behalf; does not count as their choice and is not remembered. */
  showTab(tab: PanelTab): void;
  /** When the owner last chose a tab themselves (ms since epoch; 0 if never this visit). */
  manualTabAt(): number;
  /** Sets the current tab's width. */
  setWidth(width: number): void;
  setCollapsed(collapsed: boolean): void;
  toggleCollapsed(): void;
  setExpanded(expanded: boolean): void;
};

function useViewportWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

/** `opensOn`: a tab to show for this view regardless of the remembered one (not itself remembered). */
export function usePanel(opensOn: PanelTab | null = null): PanelState {
  const [prefs, setPrefs] = useState(readPanelPrefs);
  const [expanded, setExpanded] = useState(false);
  // A tab the app brought forward (a drawing arrived). It holds for this view only: it is not the
  // owner's choice, so it is never remembered, and the next session opens on the tab they chose.
  const [brought, setBrought] = useState<PanelTab | null>(opensOn);
  const viewport = useViewportWidth();
  const manualAt = useRef(0);
  const update = useCallback((change: (current: PanelPrefs) => Partial<PanelPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...change(current) };
      writePanelPrefs(next);
      return next;
    });
  }, []);
  const tab = brought ?? prefs.tab;
  const resize = (width: number): Partial<PanelPrefs> => {
    const clamped = clampPanelWidth(width, window.innerWidth, tab);
    return tab === 'canvas' ? { canvasWidth: clamped } : { width: clamped };
  };
  return {
    tab,
    collapsed: prefs.collapsed,
    width: panelWidth({ ...prefs, tab }, viewport),
    minWidth: minPanelWidth(tab),
    expanded: expanded && !prefs.collapsed,
    setTab: (next) => {
      manualAt.current = Date.now();
      setBrought(null);
      // The Build tab exists for some sessions only, so it is shown for this view and not remembered.
      if (next === 'build') {
        setBrought('build');
        update(() => ({ collapsed: false }));
        return;
      }
      update(() => ({ tab: next, collapsed: false }));
    },
    showTab: setBrought,
    manualTabAt: () => manualAt.current,
    setWidth: (width) => update(() => resize(width)),
    setCollapsed: (collapsed) => update(() => ({ collapsed })),
    toggleCollapsed: () => update((current) => ({ collapsed: !current.collapsed })),
    setExpanded,
  };
}

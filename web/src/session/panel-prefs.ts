/** The side panel's size, tab and collapsed state, remembered in `localStorage['atrium.panel']`. */
import { useCallback, useState } from 'react';

export const PANEL_KEY = 'atrium.panel';
export const PANEL_MIN = 320;
export const PANEL_DEFAULT = 420;
/** The conversation never gets narrower than this while the panel is being dragged. */
export const MAIN_MIN = 360;
const NARROW_QUERY = '(max-width: 860px)';

export type PanelTab = 'brief' | 'canvas';
export type PanelPrefs = { width: number; collapsed: boolean; tab: PanelTab };

function isNarrow(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches;
}

export function clampPanelWidth(width: number, viewport: number): number {
  const max = Math.max(PANEL_MIN, viewport - MAIN_MIN);
  return Math.round(Math.min(Math.max(width, PANEL_MIN), max));
}

export function readPanelPrefs(): PanelPrefs {
  const fallback: PanelPrefs = { width: PANEL_DEFAULT, collapsed: isNarrow(), tab: 'brief' };
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PANEL_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null) return fallback;
    const { width, collapsed, tab } = stored as Record<string, unknown>;
    return {
      width: typeof width === 'number' && Number.isFinite(width) ? Math.max(PANEL_MIN, width) : fallback.width,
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

export type PanelState = PanelPrefs & {
  /** The panel has the main area and the conversation is a narrow column. Not remembered. */
  expanded: boolean;
  setTab(tab: PanelTab): void;
  setWidth(width: number): void;
  setCollapsed(collapsed: boolean): void;
  toggleCollapsed(): void;
  setExpanded(expanded: boolean): void;
};

export function usePanel(): PanelState {
  const [prefs, setPrefs] = useState(readPanelPrefs);
  const [expanded, setExpanded] = useState(false);
  const update = useCallback((patch: Partial<PanelPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch };
      writePanelPrefs(next);
      return next;
    });
  }, []);
  return {
    ...prefs,
    expanded: expanded && !prefs.collapsed,
    setTab: (tab) => update({ tab, collapsed: false }),
    setWidth: (width) => update({ width: clampPanelWidth(width, window.innerWidth) }),
    setCollapsed: (collapsed) => update({ collapsed }),
    toggleCollapsed: () => update({ collapsed: !prefs.collapsed }),
    setExpanded,
  };
}

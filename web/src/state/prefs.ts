/**
 * Owner preferences kept in this browser: the colour scheme and the look.
 * The resolved scheme is written to `<html data-theme>` and the look to
 * `<html data-look>`; the token stylesheets do the rest.
 */
import { create } from 'zustand';

export type ThemePref = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export const PREFS_KEY = 'atrium.prefs';
/** Follow the system setting until the owner picks a scheme. `public/theme.js` mirrors this before first paint. */
export const DEFAULT_THEME: ThemePref = 'system';

export const THEMES: readonly ThemePref[] = ['light', 'dark', 'system'];

/** The two skins of the same interface: Graphite (lit black, no colour accent) and Transit (blue-slate and amber). */
export type Look = 'graphite' | 'transit';
export const LOOKS: readonly Look[] = ['graphite', 'transit'];
/** `public/theme.js` mirrors this before first paint. */
export const DEFAULT_LOOK: Look = 'graphite';

type PrefsState = {
  theme: ThemePref;
  look: Look;
  setTheme(theme: ThemePref): void;
  setLook(look: Look): void;
};

function isThemePref(value: unknown): value is ThemePref {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

function isLook(value: unknown): value is Look {
  return typeof value === 'string' && (LOOKS as readonly string[]).includes(value);
}

function readStored(): { theme?: unknown; look?: unknown } {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {}; // unreadable or blocked storage falls back to the defaults
  }
}

export function readStoredTheme(): ThemePref {
  const { theme } = readStored();
  return isThemePref(theme) ? theme : DEFAULT_THEME;
}

export function readStoredLook(): Look {
  const { look } = readStored();
  return isLook(look) ? look : DEFAULT_LOOK;
}

/** Saves only what the owner chose; an unchosen look keeps following the default. */
function save(change: { theme?: ThemePref; look?: Look }): void {
  try {
    const { theme, look } = readStored();
    const kept = { ...(isThemePref(theme) ? { theme } : {}), ...(isLook(look) ? { look } : {}) };
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...kept, ...change }));
  } catch (error) {
    console.warn('[prefs] could not save the preference; it will apply to this tab only', error);
  }
}

function systemPrefersLight(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches;
}

export function resolveTheme(theme: ThemePref): ResolvedTheme {
  if (theme === 'system') return systemPrefersLight() ? 'light' : 'dark';
  return theme;
}

export function applyTheme(theme: ThemePref): void {
  document.documentElement.dataset.theme = resolveTheme(theme);
}

export function applyLook(look: Look): void {
  document.documentElement.dataset.look = look;
}

export const usePrefs = create<PrefsState>()((set) => ({
  theme: readStoredTheme(),
  look: readStoredLook(),
  setTheme(theme) {
    save({ theme });
    set({ theme });
    applyTheme(theme);
  },
  setLook(look) {
    save({ look });
    set({ look });
    applyLook(look);
  },
}));

/** Call once at startup: applies the stored scheme and follows the system when set to 'system'. */
export function initTheme(): void {
  applyTheme(usePrefs.getState().theme);
  applyLook(usePrefs.getState().look);
  if (typeof window.matchMedia !== 'function') return;
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    applyTheme(usePrefs.getState().theme);
  });
}

/**
 * Owner preferences kept in this browser. Currently the colour scheme.
 * The resolved scheme is written to `<html data-theme>`; tokens.css does the rest.
 */
import { create } from 'zustand';

export type ThemePref = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export const PREFS_KEY = 'atrium.prefs';
/** Follow the system setting until the owner picks a scheme. `public/theme.js` mirrors this before first paint. */
export const DEFAULT_THEME: ThemePref = 'system';

export const THEMES: readonly ThemePref[] = ['light', 'dark', 'system'];

type PrefsState = {
  theme: ThemePref;
  setTheme(theme: ThemePref): void;
};

function isThemePref(value: unknown): value is ThemePref {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

export function readStoredTheme(): ThemePref {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    const theme = typeof parsed === 'object' && parsed !== null ? (parsed as { theme?: unknown }).theme : null;
    return isThemePref(theme) ? theme : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME; // unreadable or blocked storage falls back to the default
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

export const usePrefs = create<PrefsState>()((set) => ({
  theme: readStoredTheme(),
  setTheme(theme) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ theme }));
    } catch (error) {
      console.warn('[prefs] could not save the theme; it will apply to this tab only', error);
    }
    set({ theme });
    applyTheme(theme);
  },
}));

/** Call once at startup: applies the stored scheme and follows the system when set to 'system'. */
export function initTheme(): void {
  applyTheme(usePrefs.getState().theme);
  if (typeof window.matchMedia !== 'function') return;
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    applyTheme(usePrefs.getState().theme);
  });
}

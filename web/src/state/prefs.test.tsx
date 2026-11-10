import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOOK, DEFAULT_THEME, PREFS_KEY, applyTheme, initTheme, readStoredLook, readStoredTheme, resolveTheme, usePrefs } from './prefs';

type Listener = () => void;

/** A stand-in for the system setting: `set(true)` is the OS switching to light. */
function fakeSystem(light: boolean) {
  let matches = light;
  let listeners: Listener[] = [];
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return matches;
    },
    addEventListener: (_: string, fn: Listener) => {
      listeners = [...listeners, fn];
    },
    removeEventListener: () => {},
  }));
  return {
    set(next: boolean) {
      matches = next;
      listeners.forEach((fn) => fn());
    },
  };
}

const theme = () => document.documentElement.dataset.theme;

describe('theme preference', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to following the system', () => {
    expect(DEFAULT_THEME).toBe('system');
    expect(readStoredTheme()).toBe('system');
    fakeSystem(true);
    expect(resolveTheme('system')).toBe('light');
    fakeSystem(false);
    expect(resolveTheme('system')).toBe('dark');
  });

  it('applies a chosen scheme to <html data-theme> and persists it', () => {
    fakeSystem(false);
    usePrefs.getState().setTheme('light');
    expect(theme()).toBe('light');
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')).toEqual({ theme: 'light' });
    expect(readStoredTheme()).toBe('light');
    usePrefs.getState().setTheme('dark');
    expect(theme()).toBe('dark');
    expect(readStoredTheme()).toBe('dark');
  });

  it('falls back to the default for a stored value it does not know', () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ theme: 'sepia' }));
    expect(readStoredTheme()).toBe('system');
    localStorage.setItem(PREFS_KEY, 'not json');
    expect(readStoredTheme()).toBe('system');
  });

  it('follows the system live while set to system, and ignores it once a scheme is chosen', () => {
    const system = fakeSystem(false);
    usePrefs.getState().setTheme('system');
    initTheme();
    expect(theme()).toBe('dark');
    system.set(true);
    expect(theme()).toBe('light');
    usePrefs.getState().setTheme('dark');
    system.set(false);
    system.set(true);
    expect(theme()).toBe('dark');
  });

  it('applyTheme resolves system against the current setting', () => {
    fakeSystem(true);
    applyTheme('system');
    expect(theme()).toBe('light');
  });
});

describe('look preference', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.look;
  });

  it('defaults to Graphite and falls back to it for a value it does not know', () => {
    expect(DEFAULT_LOOK).toBe('graphite');
    expect(readStoredLook()).toBe('graphite');
    localStorage.setItem(PREFS_KEY, JSON.stringify({ look: 'neon' }));
    expect(readStoredLook()).toBe('graphite');
  });

  it('applies a chosen look to <html data-look> and keeps the chosen scheme beside it', () => {
    usePrefs.getState().setTheme('light');
    usePrefs.getState().setLook('transit');
    expect(document.documentElement.dataset.look).toBe('transit');
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')).toEqual({ theme: 'light', look: 'transit' });
    usePrefs.getState().setTheme('dark');
    expect(readStoredLook()).toBe('transit');
    expect(readStoredTheme()).toBe('dark');
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { isCanvasTool } from '../session/items/canvas-tool';

afterEach(() => localStorage.clear());

it('theme.js moves preferences saved under the old name, without overwriting newer ones', () => {
  localStorage.setItem('atrium.prefs', '{"theme":"light","look":"transit"}');
  localStorage.setItem('atrium.notify', 'on');
  localStorage.setItem('simul.notify', 'off');
  new Function(readFileSync(resolve(process.cwd(), 'web/public/theme.js'), 'utf8'))();
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(localStorage.getItem('simul.prefs')).toContain('transit');
  expect(localStorage.getItem('simul.notify')).toBe('off');
  expect(Object.keys(localStorage).filter((key) => key.startsWith('atrium.'))).toEqual([]);
});

it('canvas calls in old transcripts are still canvas calls', () => {
  expect(['mcp__simul__draw_plan', 'mcp__atrium__draw_plan', 'mcp__other__draw_plan'].map((name) => isCanvasTool({ name }))).toEqual([true, true, false]);
});

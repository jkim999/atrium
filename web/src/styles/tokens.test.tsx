import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Read from disk: the test runner does not process CSS imports.
const css = readFileSync(resolve(process.cwd(), 'web/src/styles/tokens.css'), 'utf8');

type Oklch = [number, number, number];

function darkBlock(): string {
  const match = /:root\s*\{([^}]*)\}/.exec(css);
  if (!match?.[1]) throw new Error('tokens.css has no :root block');
  return match[1];
}

function token(name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(darkBlock());
  if (!match?.[1]) throw new Error(`token --${name} is not defined on :root`);
  return match[1].trim();
}

function oklch(name: string): Oklch {
  const match = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(token(name));
  if (!match) throw new Error(`--${name} is not a plain oklch() colour: ${token(name)}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function linearRgb([l, c, h]: Oklch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

function luminance(colour: Oklch): number {
  const [r, g, b] = linearRgb(colour).map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(oklch(a)), luminance(oklch(b))].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const COLOURS = [
  'ground', 'ground-2', 'ground-3', 'rule', 'rule-strong', 'text', 'text-2', 'text-3',
  'amber', 'amber-ink', 'cobalt', 'green', 'scarlet', 'grey', 'focus',
];

describe('design tokens (dark)', () => {
  it.each(COLOURS)('--%s is an in-gamut oklch colour', (name) => {
    for (const channel of linearRgb(oklch(name))) {
      expect(channel).toBeGreaterThanOrEqual(-0.001);
      expect(channel).toBeLessThanOrEqual(1.001);
    }
  });

  it('body text is at least 7:1 on every ground layer', () => {
    for (const ground of ['ground', 'ground-2', 'ground-3']) expect(contrast('text', ground)).toBeGreaterThanOrEqual(7);
  });

  it('secondary and tertiary text are at least 4.5:1 on every ground layer', () => {
    for (const ground of ['ground', 'ground-2', 'ground-3']) {
      expect(contrast('text-2', ground)).toBeGreaterThanOrEqual(4.5);
      expect(contrast('text-3', ground)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['amber', 'cobalt', 'green', 'scarlet', 'grey', 'focus'])('--%s ink is at least 3:1 on ground', (ink) => {
    expect(contrast(ink, 'ground')).toBeGreaterThanOrEqual(3);
    expect(contrast(ink, 'ground-2')).toBeGreaterThanOrEqual(3);
  });

  it('text on amber is at least 7:1', () => {
    expect(contrast('amber-ink', 'amber')).toBeGreaterThanOrEqual(7);
  });

  it('carries the fixed values from the brief', () => {
    const fixed: Record<string, string> = {
      'line-w': '2px', radius: '4px', 'radius-lg': '8px',
      's-1': '4px', 's-2': '8px', 's-3': '12px', 's-4': '16px', 's-5': '24px', 's-6': '32px', 's-7': '48px', 's-8': '64px',
      'fs-xs': '.6875rem', 'fs-sm': '.75rem', 'fs-md': '.875rem', 'fs-lg': '1rem', 'fs-xl': '1.25rem', 'fs-2xl': '1.5rem',
      font: "'Overpass Variable', system-ui, sans-serif",
      mono: "'Overpass Mono Variable', ui-monospace, monospace",
      'ease-out': 'cubic-bezier(.23,1,.32,1)', 'dur-1': '150ms', 'dur-2': '220ms',
    };
    for (const [name, value] of Object.entries(fixed)) expect(token(name)).toBe(value);
  });

  it('defines a light scheme under [data-theme=light]', () => {
    expect(css).toMatch(/\[data-theme='light'\]\s*\{[^}]*--ground:/);
  });
});

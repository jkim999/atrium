import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Read from disk: the test runner does not process CSS imports.
const read = (file: string): string => readFileSync(resolve(process.cwd(), 'web/src/styles', file), 'utf8');

type Oklch = [number, number, number];

type Scheme = 'dark' | 'light';
type Look = 'transit' | 'graphite';

/** Where each look defines each scheme. Graphite overrides Transit, so a token it leaves alone is Transit's. */
const SOURCES: Record<Look, { css: string; blocks: Record<Scheme, RegExp> }> = {
  transit: {
    css: read('tokens.css'),
    blocks: { dark: /:root\s*\{([^}]*)\}/, light: /\[data-theme='light'\]\s*\{([^}]*)\}/ },
  },
  graphite: {
    css: read('tokens-graphite.css'),
    blocks: { dark: /\[data-look='graphite'\]\s*\{([^}]*)\}/, light: /\[data-look='graphite'\]\[data-theme='light'\]\s*\{([^}]*)\}/ },
  },
};

function block(scheme: Scheme, look: Look = 'transit'): string {
  const match = SOURCES[look].blocks[scheme].exec(SOURCES[look].css);
  if (!match?.[1]) throw new Error(`the ${look} look has no ${scheme} block`);
  return match[1];
}

function token(name: string, scheme: Scheme = 'dark', look: Look = 'transit'): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(block(scheme, look));
  if (!match?.[1]) throw new Error(`token --${name} is not defined in the ${look} ${scheme} scheme`);
  return match[1].trim();
}

function oklch(name: string, scheme: Scheme, look: Look = 'transit'): Oklch {
  const value = token(name, scheme, look);
  const match = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (!match) throw new Error(`--${name} is not a plain oklch() colour: ${value}`);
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

function ratio(a: Oklch, b: Oklch): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const COLOURS = [
  'ground', 'ground-2', 'ground-3', 'rule', 'rule-strong', 'text', 'text-2', 'text-3',
  'amber', 'amber-ink', 'amber-hover', 'amber-press', 'cobalt', 'green', 'scarlet', 'grey', 'focus',
];
const GROUNDS = ['ground', 'ground-2', 'ground-3'];
const INKS = ['amber', 'cobalt', 'green', 'scarlet', 'grey', 'focus'];

/*
 * Text on amber. Dark holds 7:1. In the light scheme 7:1 cannot coexist with
 * amber being a visible line: an amber at 3:1 against a ground of luminance
 * ~0.9 has luminance <= 0.27, and no ink reaches 7:1 on a fill that dark
 * unless the fill drops below luminance 0.1 (brown, no longer amber). Light
 * therefore holds WCAG AA for text, 4.5:1.
 */
const ON_AMBER: Record<Scheme, number> = { dark: 7, light: 4.5 };

const CASES: [Look, Scheme][] = [['transit', 'dark'], ['transit', 'light'], ['graphite', 'dark'], ['graphite', 'light']];

describe.each(CASES)('design tokens (%s, %s)', (look, scheme) => {
  const contrast = (a: string, b: string) => ratio(oklch(a, scheme, look), oklch(b, scheme, look));

  it.each(COLOURS)('--%s is an in-gamut oklch colour', (name) => {
    for (const channel of linearRgb(oklch(name, scheme, look))) {
      expect(channel).toBeGreaterThanOrEqual(-0.001);
      expect(channel).toBeLessThanOrEqual(1.001);
    }
  });

  it('body text is at least 7:1 on every ground layer', () => {
    for (const ground of GROUNDS) expect(contrast('text', ground)).toBeGreaterThanOrEqual(7);
  });

  it('secondary and tertiary text are at least 4.5:1 on every ground layer', () => {
    for (const ground of GROUNDS) {
      expect(contrast('text-2', ground)).toBeGreaterThanOrEqual(4.5);
      expect(contrast('text-3', ground)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(INKS)('--%s ink is at least 3:1 on ground', (ink) => {
    expect(contrast(ink, 'ground')).toBeGreaterThanOrEqual(3);
    expect(contrast(ink, 'ground-2')).toBeGreaterThanOrEqual(3);
  });

  it('text on amber holds its threshold, hovered and pressed too', () => {
    for (const fill of ['amber', 'amber-hover', 'amber-press']) {
      expect(contrast('amber-ink', fill)).toBeGreaterThanOrEqual(ON_AMBER[scheme]);
    }
  });
});

describe.each<Look>(['transit', 'graphite'])('design tokens (%s light scheme, beyond the shared thresholds)', (look) => {
  const contrast = (a: string, b: string) => ratio(oklch(a, 'light', look), oklch(b, 'light', look));
  const oklchLight = (name: string) => oklch(name, 'light', look);

  it('redefines every colour the dark scheme defines as a plain value', () => {
    for (const name of COLOURS) expect(() => oklchLight(name)).not.toThrow();
    for (const name of ['scrim', 'shadow-pop', 'code-keyword', 'code-string', 'code-literal']) {
      expect(() => token(name, 'light', look)).not.toThrow();
    }
  });

  it('panels recede: each ground layer is darker than the one before', () => {
    const [l1, l2, l3] = GROUNDS.map((ground) => oklchLight(ground)[0]) as [number, number, number];
    expect(l2).toBeLessThan(l1);
    expect(l3).toBeLessThan(l2);
    expect(l1).toBeLessThan(1); // porcelain, not paper white
  });

  it('amber and the state inks also read as small text on the page ground (4.5:1)', () => {
    for (const ink of ['amber', 'cobalt', 'green', 'scarlet', 'grey']) {
      expect(contrast(ink, 'ground')).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('syntax inks are at least 4.5:1 on the code ground', () => {
    for (const ink of ['code-keyword', 'code-string', 'code-literal']) {
      expect(contrast(ink, 'ground-3')).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('the Graphite look', () => {
  it('has no colour accent: "yours" is the lightest value in the dark scheme and the darkest in the light one', () => {
    const [darkL, darkC] = oklch('amber', 'dark', 'graphite');
    const [lightL, lightC] = oklch('amber', 'light', 'graphite');
    expect(darkC).toBeLessThan(0.01);
    expect(lightC).toBeLessThan(0.01);
    expect(darkL).toBeGreaterThan(oklch('text', 'dark', 'graphite')[0]);
    expect(lightL).toBeLessThan(oklch('text', 'light', 'graphite')[0]);
  });

  it('"yours" stands clear of plain text on a line: at least 1.3:1 between them', () => {
    for (const scheme of ['dark', 'light'] as const) {
      expect(ratio(oklch('amber', scheme, 'graphite'), oklch('text', scheme, 'graphite'))).toBeGreaterThanOrEqual(1.3);
      expect(ratio(oklch('amber', scheme, 'graphite'), oklch('grey', scheme, 'graphite'))).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('design tokens (fixed values)', () => {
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
});

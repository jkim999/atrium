import { useEffect, useState } from 'react';
import { usePrefs } from '../state/prefs';
import { ATTENTION_ORDER, StateMark, attentionLabel } from '../ui/StateMark';

const COLOURS: ReadonlyArray<readonly [string, string]> = [
  ['ground', 'The page'], ['ground-2', 'Panels'], ['ground-3', 'Hover, raised'],
  ['rule', 'Hairlines'], ['rule-strong', 'Control borders'],
  ['text', 'Body'], ['text-2', 'Secondary'], ['text-3', 'Tertiary'],
  ['amber', 'Yours'], ['amber-ink', 'Text on amber'],
  ['cobalt', 'Working'], ['green', 'Ready'], ['scarlet', 'Failed'], ['grey', 'Quiet'],
  ['focus', 'Focus ring'],
];

const TYPE = ['fs-2xl', 'fs-xl', 'fs-lg', 'fs-md', 'fs-sm', 'fs-xs'] as const;
const SPACE = ['s-1', 's-2', 's-3', 's-4', 's-5', 's-6', 's-7', 's-8'] as const;

/** Reads the live values, so the sheet shows what tokens.css resolves to in the current scheme. */
function useTokenValues(names: readonly string[]): Record<string, string> {
  const theme = usePrefs((state) => state.theme);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const style = getComputedStyle(document.documentElement);
    setValues(Object.fromEntries(names.map((name) => [name, style.getPropertyValue(`--${name}`).trim()])));
  }, [names, theme]);
  return values;
}

export function ColourTokens() {
  const values = useTokenValues(COLOURS_NAMES);
  return (
    <div className="kit__swatches">
      {COLOURS.map(([name, use]) => (
        <div key={name} className="kit__swatch">
          <span className="kit__chip" style={{ background: `var(--${name})` }} />
          <span className="mono">--{name}</span>
          <span className="kit__use">{use} · <code>{values[name]}</code></span>
        </div>
      ))}
    </div>
  );
}

const COLOURS_NAMES = COLOURS.map(([name]) => name);

export function TypeTokens() {
  const values = useTokenValues(TYPE);
  return (
    <>
      <dl className="kit__type">
        {TYPE.map((name) => (
          <div key={name} style={{ display: 'contents' }}>
            <dt className="mono">--{name} · {values[name]}</dt>
            <dd style={{ fontSize: `var(--${name})`, lineHeight: 1.25 }}>Fix the flaky retry in the upload worker</dd>
          </div>
        ))}
      </dl>
      <div className="kit__row">
        <span style={{ fontWeight: 'var(--fw)' }}>Regular 400</span>
        <span style={{ fontWeight: 'var(--fw-medium)' }}>Medium 550</span>
        <span style={{ fontWeight: 'var(--fw-strong)' }}>Strong 700</span>
        <span className="mono">server/run/runner-hub.ts</span>
        <span className="num">12 · 0481 · 3/9</span>
      </div>
    </>
  );
}

export function SpaceTokens() {
  const values = useTokenValues(SPACE);
  return (
    <div className="kit__space">
      {SPACE.map((name) => (
        <div key={name}>
          <i style={{ width: `var(--${name})` }} />
          <span className="mono">{name} {values[name]}</span>
        </div>
      ))}
    </div>
  );
}

/** The line grammar in miniature: constant weight, 90° bends, ticks, discs, a ring, the unseen run in amber. */
export function LineSample() {
  return (
    <svg className="kit__line" width="420" height="56" viewBox="0 0 420 56" role="img" aria-label="A sample session line">
      <path d="M8 40h150a4 4 0 0 0 4-4v-16a4 4 0 0 1 4-4h110" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M276 16h112" fill="none" stroke="var(--amber)" strokeWidth="2" />
      {[40, 84, 128].map((x) => <circle key={x} cx={x} cy="40" r="4" fill="currentColor" />)}
      <circle cx="196" cy="16" r="4" fill="var(--scarlet)" />
      <circle cx="240" cy="16" r="4" fill="currentColor" />
      <circle cx="300" cy="16" r="4" fill="var(--amber)" />
      <circle cx="344" cy="16" r="4" fill="var(--amber)" />
      <circle cx="394" cy="16" r="6.5" fill="var(--ground)" stroke="var(--amber)" strokeWidth="2.5" />
      <path d="M276 9v14" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function StateMarks() {
  return (
    <div className="kit__marks">
      {ATTENTION_ORDER.map((attention) => (
        <div key={attention}>
          <StateMark attention={attention} decorative />
          <StateMark attention={attention} size="sm" decorative />
          <span>{attentionLabel(attention)}</span>
        </div>
      ))}
    </div>
  );
}

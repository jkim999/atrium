/* Dev-only: every token and every ui/ control in one place. Registered at /dev/kit when import.meta.env.DEV. */
import { ListFilter, Plus, Search, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { type ThemePref, usePrefs } from '../state/prefs';
import { Banner } from '../ui/Banner';
import { Button, type ButtonVariant } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import { Markdown } from '../ui/Markdown';
import { Popover } from '../ui/Popover';
import type { Placement } from '../ui/popover-position';
import { Skeleton } from '../ui/Skeleton';
import { TabPanel, Tabs } from '../ui/Tabs';
import { ColourTokens, LineSample, SpaceTokens, StateMarks, TypeTokens } from './kit-tokens';
import './kit.css';

const VARIANTS: readonly ButtonVariant[] = ['primary', 'outline', 'quiet'];
const PLACEMENTS: readonly Placement[] = ['bottom-start', 'bottom-end', 'top-start', 'right-start'];
const THEMES: readonly ThemePref[] = ['dark', 'light', 'system'];

const MARKDOWN = `## Retry policy

The worker now backs off **0.5 → 8 s** and gives up after five attempts. See \`server/run/runner-hub.ts\` and the [design note](https://example.com/retry).

- [x] Cap the delay
- [ ] Surface the last error in the brief

| Attempt | Delay | Outcome |
| ------- | ----- | ------- |
| 1 | 0.5 s | timeout |
| 2 | 1 s | ok |

\`\`\`ts
// Exponential, capped.
export function backoffDelay(attempt: number): number {
  return Math.min(8000, 500 * 2 ** attempt);
}
\`\`\`

> Untrusted text stays text: <script>alert(1)</script> and ![a diagram](https://example.com/d.png) do not load anything.`;

function Band({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="kit__band">
      <header>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </header>
      <div className="kit__body">{children}</div>
    </section>
  );
}

function Buttons() {
  return (
    <>
      {VARIANTS.map((variant) => (
        <div key={variant} className="kit__row">
          <span className="kit__caption">{variant}</span>
          <Button variant={variant}>Send to Claude</Button>
          <Button variant={variant} icon={<Plus size={16} aria-hidden="true" />}>New session</Button>
          <Button variant={variant} loading>Send to Claude</Button>
          <Button variant={variant} disabled>Discard</Button>
          <Button variant={variant} size="sm">Retry</Button>
          <Button variant={variant} size="sm" loading>Retry</Button>
          <Button variant={variant} size="sm" disabled>Retry</Button>
        </div>
      ))}
    </>
  );
}

function IconButtons() {
  const [pressed, setPressed] = useState(true);
  return (
    <div className="kit__row">
      <IconButton label="Search"><Search size={16} /></IconButton>
      <IconButton label="Filter" pressed={pressed} onClick={() => setPressed(!pressed)}><ListFilter size={16} /></IconButton>
      <IconButton label="New session" variant="outline"><Plus size={16} /></IconButton>
      <IconButton label="Close" disabled><X size={16} /></IconButton>
      <IconButton label="Search" size="sm"><Search size={14} /></IconButton>
      <IconButton label="Close" size="sm" variant="outline"><X size={14} /></IconButton>
    </div>
  );
}

function TabsDemo() {
  const [value, setValue] = useState('brief');
  const dot = <span className="visually-hidden">changed</span>;
  return (
    <div>
      <Tabs
        id="kit-tabs"
        label="Side panel"
        value={value}
        onChange={setValue}
        tabs={[
          { id: 'brief', label: 'Brief' },
          { id: 'canvas', label: 'Canvas', badge: <span className="num" style={{ color: 'var(--amber)' }}>2{dot}</span> },
          { id: 'files', label: 'Files' },
          { id: 'off', label: 'Unavailable', disabled: true },
        ]}
      />
      {(['brief', 'canvas', 'files'] as const).map((id) => (
        <TabPanel key={id} tabsId="kit-tabs" id={id} active={value === id}>
          <p style={{ paddingTop: 'var(--s-3)', color: 'var(--text-2)' }}>The {id} panel. Arrow keys, Home and End move between tabs.</p>
        </TabPanel>
      ))}
    </div>
  );
}

function PopoverBody({ close }: { close: () => void }) {
  return (
    <div className="kit__pop">
      <p>Escape, a press outside, or Tab past the last control closes this.</p>
      <div className="kit__row">
        <Button size="sm" variant="primary" onClick={close}>Apply</Button>
        <Button size="sm" variant="quiet" onClick={close}>Cancel</Button>
      </div>
    </div>
  );
}

function Popovers() {
  return (
    <>
      <div className="kit__row">
        {PLACEMENTS.map((placement) => (
          <Popover
            key={placement}
            label={`Example, ${placement}`}
            placement={placement}
            trigger={(props) => <Button {...props}>{placement}</Button>}
          >
            {(close) => <PopoverBody close={close} />}
          </Popover>
        ))}
      </div>
      <div className="kit__clip">
        <p>A scrolling, clipping box. The popover escapes it.</p>
        <Popover label="Inside a clipping box" trigger={(props) => <Button size="sm" {...props}>Open inside</Button>}>
          {(close) => <PopoverBody close={close} />}
        </Popover>
        <p style={{ marginTop: 'var(--s-6)' }}>End of box.</p>
      </div>
    </>
  );
}

export default function Kit() {
  const theme = usePrefs((state) => state.theme);
  const setTheme = usePrefs((state) => state.setTheme);
  return (
    <div className="kit">
      <main className="kit__sheet">
        <div className="kit__head">
          <div>
            <h1>Atrium kit</h1>
            <p>Tokens and shared controls. Hover, focus and press states are live: use the pointer and the Tab key.</p>
          </div>
          <div className="kit__theme" role="group" aria-label="Colour scheme">
            {THEMES.map((option) => (
              <Button key={option} size="sm" variant="quiet" aria-pressed={theme === option} onClick={() => setTheme(option)}>
                {option}
              </Button>
            ))}
          </div>
        </div>
        <Band title="Colour" note="Colour is reserved for meaning. Amber is yours."><ColourTokens /></Band>
        <Band title="Type" note="Overpass and Overpass Mono, fixed rem scale."><TypeTokens /></Band>
        <Band title="Spacing"><SpaceTokens /></Band>
        <Band title="Line" note="--line-w, 90° bends, the unseen run in amber."><LineSample /></Band>
        <Band title="StateMark" note="Ink and shape together; md and sm."><StateMarks /></Band>
        <Band title="Button" note="Default, icon, loading, disabled; md then sm."><Buttons /></Band>
        <Band title="IconButton" note="Named by label; the second is a toggle."><IconButtons /></Band>
        <Band title="Tabs"><TabsDemo /></Band>
        <Band title="Popover" note="The one elevated surface."><Popovers /></Band>
        <Band title="Kbd">
          <div className="kit__row">
            <Kbd>⌘K</Kbd><Kbd>Esc</Kbd><Kbd>j</Kbd><Kbd>k</Kbd><Kbd>Enter</Kbd><Kbd>Shift+Enter</Kbd>
          </div>
        </Band>
        <Band title="Skeleton" note="Loading rows and lines.">
          <div className="kit__skeleton">
            <Skeleton width="40%" height={14} /><Skeleton height={14} /><Skeleton width="72%" height={14} />
          </div>
        </Band>
        <Band title="Banner" note="In the layout, never over content.">
          <div className="kit__stack">
            <Banner tone="error" action={{ label: 'Retry', onClick: () => {} }}>Can't reach Atrium's server. Showing the last data.</Banner>
            <Banner tone="warn">Also open in a terminal (pid 4812). Sending is paused until that session closes.</Banner>
            <Banner tone="info" action={{ label: 'Reload', onClick: () => {}, loading: true }}>Reconnected. Fetching what changed.</Banner>
          </div>
        </Band>
        <Band title="Markdown" note="Untrusted text, rendered inert."><Markdown text={MARKDOWN} /></Band>
      </main>
    </div>
  );
}

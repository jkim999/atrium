import { type KeyboardEvent, type ReactNode, useRef } from 'react';
import { cx } from './cx';
import './ui.css';

export type TabItem = {
  id: string;
  label: ReactNode;
  /** Trailing mark, e.g. a changed-since-viewed dot or a count. */
  badge?: ReactNode;
  disabled?: boolean;
};

export type TabsProps = {
  /** Unique on the page; ties tabs to their `TabPanel`s. */
  id: string;
  /** Accessible name of the tab list. */
  label: string;
  tabs: readonly TabItem[];
  /** The selected tab's id. */
  value: string;
  onChange: (id: string) => void;
  /** sm for strips inside panels (28px), md (default, 36px). */
  size?: 'sm' | 'md';
  className?: string;
};

const tabId = (tabsId: string, id: string) => `${tabsId}-tab-${id}`;
const panelId = (tabsId: string, id: string) => `${tabsId}-panel-${id}`;

function targetIndex(key: string, current: number, enabled: readonly number[]): number | null {
  const at = enabled.indexOf(current);
  const last = enabled.length - 1;
  if (enabled.length === 0) return null;
  if (key === 'ArrowRight') return enabled[at >= last ? 0 : at + 1] ?? null;
  if (key === 'ArrowLeft') return enabled[at <= 0 ? last : at - 1] ?? null;
  if (key === 'Home') return enabled[0] ?? null;
  if (key === 'End') return enabled[last] ?? null;
  return null;
}

/** ARIA tabs with automatic activation: arrows, Home and End move and select. */
export function Tabs({ id, label, tabs, value, onChange, size = 'md', className }: TabsProps) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = tabs.findIndex((tab) => tab.id === value);
    const enabled = tabs.flatMap((tab, index) => (tab.disabled ? [] : [index]));
    const next = targetIndex(event.key, current, enabled);
    const tab = next === null ? undefined : tabs[next];
    if (!tab) return;
    event.preventDefault();
    onChange(tab.id);
    listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(tabId(id, tab.id))}`)?.focus();
  };

  return (
    <div ref={listRef} role="tablist" aria-label={label} className={cx('tabs', className)} data-size={size} onKeyDown={onKeyDown}>
      {tabs.map((tab) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={tabId(id, tab.id)}
            className="tabs__tab"
            aria-selected={selected}
            aria-controls={panelId(id, tab.id)}
            tabIndex={selected ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
            {tab.badge}
          </button>
        );
      })}
    </div>
  );
}

export type TabPanelProps = {
  /** The `id` of the `Tabs` this panel belongs to. */
  tabsId: string;
  /** The tab's id. */
  id: string;
  active: boolean;
  /** Keep the panel in the DOM (hidden) when inactive, to preserve scroll or canvas state. */
  keepMounted?: boolean;
  className?: string;
  children: ReactNode;
};

export function TabPanel({ tabsId, id, active, keepMounted = false, className, children }: TabPanelProps) {
  if (!active && !keepMounted) return null;
  return (
    <div role="tabpanel" id={panelId(tabsId, id)} aria-labelledby={tabId(tabsId, id)} hidden={!active} className={className}>
      {children}
    </div>
  );
}

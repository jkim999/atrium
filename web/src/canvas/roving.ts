import { type KeyboardEvent, useState } from 'react';

const ATTR = 'data-roving';

/**
 * Roving tabindex over a list of ids: one stop in the tab order, arrow keys
 * (and Home/End) move between items. Items carry `data-roving`.
 */
export function useRoving<E extends Element = HTMLElement>(ids: readonly string[]) {
  const [current, setCurrent] = useState<string | null>(null);
  const active = current !== null && ids.includes(current) ? current : (ids[0] ?? null);

  const onKeyDown = (event: KeyboardEvent<E>) => {
    const keys: Record<string, (i: number, n: number) => number> = {
      ArrowDown: (i, n) => Math.min(n - 1, i + 1), ArrowUp: (i) => Math.max(0, i - 1),
      Home: () => 0, End: (_i, n) => n - 1,
    };
    const move = keys[event.key];
    const item = (event.target as Element).closest(`[${ATTR}]`);
    if (!move || !item) return;
    const all = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(`[${ATTR}]`));
    const next = all[move(all.indexOf(item as HTMLElement), all.length)];
    if (!next) return;
    event.preventDefault();
    setCurrent(next.getAttribute(ATTR));
    next.focus();
  };
  return {
    onKeyDown,
    /** Props for one item: its id, tab stop and focus tracking. */
    item: (id: string) => ({
      [ATTR]: id, tabIndex: id === active ? 0 : -1, onFocus: () => setCurrent(id),
    }),
  };
}

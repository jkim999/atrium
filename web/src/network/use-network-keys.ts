/**
 * Keyboard for the Network: j/k and the arrows move a roving focus between
 * rows, Right/Left step into and out of a row's stations, n opens New session,
 * / focuses the project filter. Enter is the link's own behaviour.
 */
import { useEffect, useRef } from 'react';
import { shortcutBlocked } from '../ui/keys';

export type NetworkKeys = {
  /** Session ids in display order. */
  order: readonly string[];
  /** The row that is the list's tab stop. */
  current: string | null;
  onNew: () => void;
  onFilter: () => void;
};

const rowLink = (id: string) => document.querySelector<HTMLElement>(`[data-session="${CSS.escape(id)}"] [data-row-link]`);

function focusedRow(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-session]') : null;
}

/**
 * From a focused row, one row up or down. With no row focused the first press
 * lands on the list's tab stop itself (the top row, or the row last opened):
 * stepping from it would skip the row that needs the owner most.
 */
function moveRow(keys: NetworkKeys, step: 1 | -1): boolean {
  const focused = focusedRow()?.dataset.session;
  const at = focused === undefined ? -1 : keys.order.indexOf(focused);
  const next = at < 0
    ? keys.current ?? keys.order[0]
    : keys.order[Math.max(0, Math.min(keys.order.length - 1, at + step))];
  const link = next === undefined ? null : rowLink(next);
  if (!link) return false;
  link.focus();
  link.closest<HTMLElement>('[data-session]')?.scrollIntoView?.({ block: 'nearest' });
  return true;
}

/** Right from a row's title enters its line at the terminus; Left from the first station returns. */
function moveWithinRow(key: string): boolean {
  const active = document.activeElement;
  const row = focusedRow();
  if (!row || !(active instanceof HTMLElement)) return false;
  if (key === 'ArrowRight' && active.matches('[data-row-link]')) {
    const stations = row.querySelectorAll<HTMLElement>('[data-station]');
    stations[stations.length - 1]?.focus();
    return stations.length > 0;
  }
  if (key === 'ArrowLeft' && active.matches('[data-station]')) {
    row.querySelector<HTMLElement>('[data-row-link]')?.focus();
    return true;
  }
  return false;
}

function handle(event: KeyboardEvent, keys: NetworkKeys): boolean {
  switch (event.key) {
    case 'j':
    case 'ArrowDown':
      return moveRow(keys, 1);
    case 'k':
    case 'ArrowUp':
      return moveRow(keys, -1);
    case 'ArrowRight':
    case 'ArrowLeft':
      return moveWithinRow(event.key);
    case 'n':
      keys.onNew();
      return true;
    case '/':
      keys.onFilter();
      return true;
    default:
      return false;
  }
}

export function useNetworkKeys(keys: NetworkKeys): void {
  const latest = useRef(keys);
  latest.current = keys;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (shortcutBlocked(event)) return;
      if (handle(event, latest.current)) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

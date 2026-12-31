/**
 * Which session's menu is open, and where. One menu serves every place that lists sessions (the
 * Network's rows, the rail); `SessionMenu` renders it.
 */
import type { MouseEvent } from 'react';
import { create } from 'zustand';
import type { AnchorRect } from './popover-position';

type SessionMenuState = { open: boolean; id: string | null; anchor: AnchorRect | null };

export const useSessionMenu = create<SessionMenuState>()(() => ({ open: false, id: null, anchor: null }));

/** Open beside a control. */
export function openSessionMenu(id: string, control: Element): void {
  const { left, top, width, height } = control.getBoundingClientRect();
  useSessionMenu.setState({ open: true, id, anchor: { left, top, width, height } });
}

/** The session and the spot stay while the panel leaves. */
export const closeSessionMenu = (): void => useSessionMenu.setState({ open: false });

/** `onContextMenu` for a session's row or mark. With Shift held the browser's own menu opens instead. */
export const sessionMenuHandler = (id: string) => (event: MouseEvent<HTMLElement>): void => {
  if (event.shiftKey) return;
  event.preventDefault();
  // The menu key reports no pointer position: open beside the element then.
  if (event.clientX === 0 && event.clientY === 0) return openSessionMenu(id, event.currentTarget);
  useSessionMenu.setState({ open: true, id, anchor: { left: event.clientX, top: event.clientY, width: 0, height: 0 } });
};

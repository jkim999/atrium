import { Bell, BellOff } from 'lucide-react';
import { useNotify, useNotifyStatus } from '../state/notify';
import { IconButton } from '../ui/IconButton';

const LABELS = {
  on: 'Notifications are on: turn off',
  off: 'Notify me when a session needs me, stops or finishes',
  blocked: 'Notifications are blocked for this page in your browser settings',
} as const;

/** Turns desktop notifications on or off. Absent where the browser has none. */
export function NotifyToggle() {
  const status = useNotifyStatus();
  if (status === 'unsupported') return null;
  const toggle = () => {
    if (status === 'on') useNotify.getState().disable();
    else void useNotify.getState().enable();
  };
  return (
    <IconButton label={LABELS[status]} pressed={status === 'on'} aria-disabled={status === 'blocked' || undefined} onClick={toggle}>
      {status === 'on' ? <Bell size={16} aria-hidden="true" /> : <BellOff size={16} aria-hidden="true" />}
    </IconButton>
  );
}

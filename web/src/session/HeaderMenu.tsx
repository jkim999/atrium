import type { SessionEntry } from '@shared/schema';
import { Archive, Copy, Ellipsis, EyeOff, Milestone, Pencil, Pin, PinOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconButton } from '../ui/IconButton';
import { Popover } from '../ui/Popover';
import { useSessions } from '../state/sessions';
import { placesFor } from '../ui/session-places';
import { copyText, resumeCommand } from './format';

export type HeaderMenuProps = {
  entry: SessionEntry;
  onRename: () => void;
  onFlags: (flags: { pinned?: boolean; archived?: boolean }) => Promise<void>;
  onMarkUnseen: () => Promise<void>;
  /** Start a build from this session; absent when it is in one or builds are switched off. */
  onTrack?: () => Promise<unknown>;
  /** Told why an action failed (or null when one starts), to show beside the title. */
  onError: (message: string | null) => void;
};

type Item = { label: string; icon: ReactNode; run: () => void | Promise<unknown> };

function itemsFor({ entry, onRename, onFlags, onMarkUnseen, onTrack }: HeaderMenuProps): Item[] {
  return [
    { label: 'Rename', icon: <Pencil size={14} aria-hidden="true" />, run: onRename },
    entry.pinned
      ? { label: 'Unpin', icon: <PinOff size={14} aria-hidden="true" />, run: () => onFlags({ pinned: false }) }
      : { label: 'Pin', icon: <Pin size={14} aria-hidden="true" />, run: () => onFlags({ pinned: true }) },
    {
      label: entry.archived ? 'Unarchive' : 'Archive',
      icon: <Archive size={14} aria-hidden="true" />,
      run: () => onFlags({ archived: !entry.archived }),
    },
    ...placesFor(entry).map(({ place, label, icon: Icon }): Item => ({
      label, icon: <Icon size={14} aria-hidden="true" />, run: () => useSessions.getState().patch(entry.id, { place }),
    })),
    { label: 'Mark unseen', icon: <EyeOff size={14} aria-hidden="true" />, run: onMarkUnseen },
    ...(onTrack ? [{ label: 'Track as a build', icon: <Milestone size={14} aria-hidden="true" />, run: onTrack }] : []),
    {
      label: 'Copy resume command',
      icon: <Copy size={14} aria-hidden="true" />,
      run: async () => {
        if (!(await copyText(resumeCommand(entry.id)))) throw new Error('The browser did not allow copying.');
      },
    },
  ];
}

export function HeaderMenu(props: HeaderMenuProps) {
  const { onError } = props;
  const choose = (item: Item, close: () => void) => {
    close();
    onError(null);
    Promise.resolve()
      .then(item.run)
      .catch((cause: unknown) => onError(`${item.label} failed: ${cause instanceof Error ? cause.message : 'unknown error'}`));
  };
  return (
    <Popover
      label="Session menu"
      placement="bottom-end"
      className="ses-menu"
      trigger={(trigger) => (
        <IconButton label="Session menu" {...trigger}>
          <Ellipsis size={16} aria-hidden="true" />
        </IconButton>
      )}
    >
      {(close) => (
        <ul className="ses-menu__list">
          {itemsFor(props).map((item) => (
            <li key={item.label}>
              <button type="button" className="ses-menu__item" onClick={() => choose(item, close)}>
                {item.icon}
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}

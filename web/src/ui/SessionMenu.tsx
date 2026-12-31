/**
 * The menu of one session, opened by right-clicking it wherever sessions are listed: rename it,
 * move it, pin it, put it away. Renaming happens in the menu itself, since a rail mark has no title
 * to edit in place. A failure is said here, and the menu stays open to try again.
 */
import type { SessionEntry } from '@shared/schema';
import { Archive, ArrowDown, ArrowUp, ArrowUpToLine, Copy, EyeOff, type LucideIcon, Pencil, Pin, PinOff } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useMatch } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { copyText, resumeCommand } from '../session/format';
import { type SessionGroup, type Step, sortAtFor, useGroupedSessions, useSessions } from '../state/sessions';
import { Popover } from './Popover';
import { closeSessionMenu, useSessionMenu } from './session-menu-store';
import { placesFor } from './session-places';

type Item = { label: string; icon: LucideIcon; disabled?: boolean; run: () => Promise<void> };

const STEPS: ReadonlyArray<{ step: Step; label: string; icon: LucideIcon }> = [
  { step: 'top', label: 'Move to top', icon: ArrowUpToLine },
  { step: 'up', label: 'Move up', icon: ArrowUp },
  { step: 'down', label: 'Move down', icon: ArrowDown },
];

function moveItems(entry: SessionEntry, groups: readonly SessionGroup[]): Item[] {
  const { patch } = useSessions.getState();
  return STEPS.map(({ step, label, icon }) => {
    const sortAt = sortAtFor(groups, entry.id, step);
    return { label, icon, disabled: sortAt === null, run: async () => (sortAt === null ? undefined : patch(entry.id, { sortAt })) };
  });
}

function otherItems(entry: SessionEntry): Item[] {
  const { patch, markUnseen } = useSessions.getState();
  return [
    { label: entry.pinned ? 'Unpin' : 'Pin', icon: entry.pinned ? PinOff : Pin, run: () => patch(entry.id, { pinned: !entry.pinned }) },
    { label: entry.archived ? 'Unarchive' : 'Archive', icon: Archive, run: () => patch(entry.id, { archived: !entry.archived }) },
    { label: 'Mark unseen', icon: EyeOff, run: () => markUnseen(entry.id) },
    {
      label: 'Copy resume command',
      icon: Copy,
      run: async () => {
        if (!(await copyText(resumeCommand(entry.id)))) throw new Error('The browser did not allow copying.');
      },
    },
  ];
}

function RenameField({ title, onCommit, onDone }: { title: string; onCommit: (title: string) => void; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const next = event.currentTarget.value.trim();
    if (next === '' || next === title) onDone();
    else onCommit(next);
  };
  return (
    <input ref={ref} className="ses-field ses-menu__field" type="text" aria-label="Session title" defaultValue={title} maxLength={200} onKeyDown={onKeyDown} />
  );
}

/** Up, Down, Home and End move between the items. */
function onListKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('.ses-menu__item:not(:disabled)')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1 + items.length, Home: 0, End: items.length - 1 }[event.key];
  if (to === undefined || items.length === 0) return;
  event.preventDefault();
  event.stopPropagation(); // the arrows also step through the Network's rows
  items[to % items.length]?.focus();
}

function Menu({ entry, close }: { entry: SessionEntry; close: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const groups = useGroupedSessions();
  // Up and down only mean something beside the rows they pass.
  const onNetwork = useMatch('/') !== null;

  const run = (label: string, action: () => Promise<void>) => {
    if (busy) return;
    setError(null);
    setBusy(true);
    action().then(close, (cause: unknown) => {
      setBusy(false);
      setError(`${label} failed: ${errorMessage(cause)}`);
    });
  };
  const problem = error !== null && <p className="ses-menu__error" role="alert">{error}</p>;
  if (renaming) {
    return (
      <>
        <RenameField title={entry.title} onDone={close} onCommit={(title) => run('Rename', () => useSessions.getState().patch(entry.id, { title }))} />
        {problem}
      </>
    );
  }

  const places = placesFor(entry).map(({ place, label, icon }): Item => ({ label, icon, run: () => useSessions.getState().patch(entry.id, { place }) }));
  const sections = [places, onNetwork ? moveItems(entry, groups) : [], otherItems(entry)].filter((items) => items.length > 0);
  return (
    <div onKeyDown={onListKeyDown}>
      <ul className="ses-menu__list ses-menu__group">
        <li>
          <button type="button" className="ses-menu__item" onClick={() => setRenaming(true)}>
            <Pencil size={14} aria-hidden="true" />
            Rename
          </button>
        </li>
      </ul>
      {sections.map((items) => (
        <ul key={items[0]?.label} className="ses-menu__list ses-menu__group">
          {items.map(({ label, icon: Icon, disabled, run: action }) => (
            <li key={label}>
              <button type="button" className="ses-menu__item" disabled={disabled} onClick={() => run(label, action)}>
                <Icon size={14} aria-hidden="true" />
                {label}
              </button>
            </li>
          ))}
        </ul>
      ))}
      {problem}
    </div>
  );
}

export function SessionMenu() {
  const { open, id, anchor } = useSessionMenu();
  const entry = useSessions((state) => (id === null ? undefined : state.entries[id]));
  return (
    <Popover
      label={entry === undefined ? 'Session menu' : `Menu for ${entry.title}`}
      className="ses-menu"
      anchor={anchor}
      open={open && entry !== undefined}
      onOpenChange={(next) => {
        if (!next) closeSessionMenu();
      }}
    >
      {(close) => entry !== undefined && <Menu key={entry.id} entry={entry} close={close} />}
    </Popover>
  );
}

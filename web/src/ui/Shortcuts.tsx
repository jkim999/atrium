/**
 * The keyboard-shortcut sheet: every single-key shortcut, grouped by where it
 * works. Opened with `?` (outside text fields) or from the command palette.
 * A native <dialog> like the palette, and like it, it does not animate.
 */
import { type MouseEvent as ReactMouseEvent, useEffect, useLayoutEffect, useRef } from 'react';
import { Kbd } from './Kbd';
import { shortcutBlocked } from './keys';
import { paletteShortcut } from './palette-store';
import { useShortcuts } from './shortcuts-store';
import './shortcuts.css';

type Shortcut = { keys: readonly string[]; does: string };
type Group = { title: string; shortcuts: readonly Shortcut[] };

export function shortcutGroups(): Group[] {
  return [
    {
      title: 'Anywhere',
      shortcuts: [
        { keys: [paletteShortcut()], does: 'Find a session or run an action' },
        { keys: ['?'], does: 'Show this list' },
      ],
    },
    {
      title: 'Network',
      shortcuts: [
        { keys: ['j', 'k'], does: 'Next and previous session (the arrows work too)' },
        { keys: ['Enter'], does: 'Open the session' },
        { keys: ['→', '←'], does: "Step into a session's turns, and back out" },
        { keys: ['n'], does: 'New session' },
        { keys: ['/'], does: 'Filter by project' },
      ],
    },
    {
      title: 'Pond',
      shortcuts: [
        { keys: ['Tab'], does: 'Step through the sessions; Enter opens the one in focus' },
        { keys: ['Esc'], does: 'Back to the Network' },
      ],
    },
    {
      title: 'Session',
      shortcuts: [
        { keys: ['r'], does: 'Write a message' },
        { keys: ['a'], does: 'Go to the request waiting on you (⌥A from the message field)' },
        { keys: ['[', ']'], does: 'Previous and next turn' },
        { keys: ['b', 'c'], does: 'Brief and Canvas' },
        { keys: ['\\'], does: 'Show or hide the side panel' },
        { keys: ['F2'], does: 'Rename' },
        { keys: ['Esc'], does: 'Stop the running turn (from the message field)' },
        { keys: ['g', 'n'], does: 'Next session that needs you' },
        { keys: ['g', 'b'], does: 'The Build tab, for a session in a build' },
        { keys: ['g', 'h'], does: 'Back to the Network' },
      ],
    },
  ];
}

/** `?` opens the sheet, unless a field or dialog has the keyboard. */
function useShortcutsKey(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '?' || shortcutBlocked(event)) return;
      event.preventDefault();
      useShortcuts.getState().show();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

function ShortcutsDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const hide = useShortcuts((state) => state.hide);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    // jsdom has no showModal; the attribute keeps the dialog rendered there.
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    el.focus();
    return () => {
      if (el.open && typeof el.close === 'function') el.close();
      const opener = useShortcuts.getState().opener;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  // A press on the backdrop lands on the dialog element itself.
  const onBackdrop = (event: ReactMouseEvent) => {
    if (event.target === dialog.current) hide();
  };
  return (
    <dialog
      ref={dialog}
      className="shortcuts"
      aria-label="Keyboard shortcuts"
      tabIndex={-1}
      onMouseDown={onBackdrop}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' && event.key !== '?') return;
        event.preventDefault();
        event.stopPropagation();
        hide();
      }}
      onCancel={(event) => {
        event.preventDefault();
        hide();
      }}
    >
      <h2 className="shortcuts__title">Keyboard shortcuts</h2>
      <div className="shortcuts__groups">
        {shortcutGroups().map((group) => (
          <section key={group.title} className="shortcuts__group" aria-label={group.title}>
            <h3 className="shortcuts__heading">{group.title}</h3>
            <dl className="shortcuts__list">
              {group.shortcuts.map((shortcut) => (
                <div key={shortcut.does} className="shortcuts__row">
                  <dt className="shortcuts__keys">{shortcut.keys.map((key) => <Kbd key={key}>{key}</Kbd>)}</dt>
                  <dd className="shortcuts__does">{shortcut.does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="shortcuts__note">Single keys work when no text field has focus. <Kbd>Esc</Kbd> closes this.</p>
    </dialog>
  );
}

/** Mounted once in the shell. Renders nothing until opened. */
export function Shortcuts() {
  const open = useShortcuts((state) => state.open);
  useShortcutsKey();
  return open ? <ShortcutsDialog /> : null;
}

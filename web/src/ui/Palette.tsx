/**
 * The command palette: jump to any session by title, project or turn label, or
 * run one of a few actions. Opened with ⌘K / Ctrl+K from anywhere. It is the
 * one modal in the app, a native <dialog>: the owner asked for it, and it must
 * hold the keyboard until it is dismissed.
 */
import { ArrowLeft, Bell, Check, ChevronRight, Contrast, FileText, Fish, Keyboard, Layers, type LucideIcon, Milestone, Monitor, Moon, Plus, Search, Sun } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useNotify, useNotifyStatus } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { useSettings } from '../state/settings';
import { groupEntries, readyIds, useSessions } from '../state/sessions';
import { useStationIndex } from '../state/station-index';
import { Kbd } from './Kbd';
import { StateMark, attentionLabel } from './StateMark';
import { type ActionHit, type ActionId, type Hit, type SessionHit, actionHits, sessionHits, sessionsToPeek } from './palette-items';
import { usePalette } from './palette-store';
import { useSessionActions } from './session-actions';
import { useShortcuts } from './shortcuts-store';
import './palette.css';

/** Typing settles for this long before the palette asks the server for turn labels. */
const PEEK_DELAY_MS = 180;

const ACTION_ICONS: Record<ActionId, LucideIcon> = {
  'new-session': Plus,
  'theme-light': Sun,
  'theme-dark': Moon,
  'theme-system': Monitor,
  'look-graphite': Contrast,
  'look-transit': Contrast,
  'batch-runs': Layers,
  network: ArrowLeft,
  notify: Bell,
  shortcuts: Keyboard,
  session: ChevronRight,
  'auto-summary': FileText,
  builds: Milestone,
  pond: Fish,
  'quiet-ready': Moon,
};

/** Navigation state the Network reads to open its New session panel. */
export type NetworkIntent = { newSession?: number };

/** ⌘K / Ctrl+K toggles the palette wherever focus is, text fields included. */
function usePaletteShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      usePalette.getState().toggle();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

/** The index in attention order, ignoring the Network's project filter: the palette reaches every session. */
function useOrderedSessions() {
  const entries = useSessions((state) => state.entries);
  const filters = useSessions((state) => state.filters);
  return useMemo(
    () => groupEntries(entries, { ...filters, project: null }).flatMap((group) => group.entries),
    [entries, filters],
  );
}

function useRun(): (hit: Hit) => void {
  const navigate = useNavigate();
  return (hit) => {
    usePalette.getState().hide();
    if (hit.kind === 'session') {
      navigate(hit.station ? `/s/${hit.entry.id}?station=${encodeURIComponent(hit.station.uuid)}` : `/s/${hit.entry.id}`);
      return;
    }
    const sessions = useSessions.getState();
    switch (hit.id) {
      case 'new-session':
        return navigate('/', { state: { newSession: Date.now() } satisfies NetworkIntent });
      case 'network':
        return navigate('/');
      case 'pond':
        return navigate('/pond');
      case 'quiet-ready':
        return void sessions.moveToQuiet(readyIds(sessions.entries, sessions.filters));
      case 'batch-runs':
        return void sessions.setFilters({ programmatic: !sessions.filters.programmatic });
      case 'theme-light':
        return usePrefs.getState().setTheme('light');
      case 'theme-dark':
        return usePrefs.getState().setTheme('dark');
      case 'theme-system':
        return usePrefs.getState().setTheme('system');
      case 'look-graphite':
        return usePrefs.getState().setLook('graphite');
      case 'look-transit':
        return usePrefs.getState().setLook('transit');
      case 'auto-summary':
        return void useSettings.getState().setAutoSummary(useSettings.getState().autoSummary === false);
      case 'builds':
        return void useSettings.getState().setBuilds(useSettings.getState().builds === false);
      case 'shortcuts':
        // After the palette has closed and handed focus back, so the sheet returns it to the same place.
        return void queueMicrotask(() => useShortcuts.getState().show());
      case 'session':
        return useSessionActions.getState().actions.find((action) => `session:${action.key}` === hit.key)?.run();
      case 'notify':
        return void (useNotify.getState().enabled ? useNotify.getState().disable() : useNotify.getState().enable());
    }
  };
}

function SessionOption({ hit }: { hit: SessionHit }) {
  const { entry, station } = hit;
  return (
    <>
      <StateMark attention={entry.attention} decorative />
      <span className="palette__text">
        <span className="palette__title truncate">{entry.title}</span>
        {station && <span className="palette__station truncate">{station.label}</span>}
      </span>
      <span className="palette__meta truncate">{entry.project}</span>
      <span className="visually-hidden">, {attentionLabel(entry.attention)}</span>
    </>
  );
}

function ActionOption({ hit }: { hit: ActionHit }) {
  const Icon = ACTION_ICONS[hit.id];
  return (
    <>
      <Icon className="palette__icon" size={16} aria-hidden="true" />
      <span className="palette__text">
        <span className="palette__title truncate">{hit.label}</span>
      </span>
      {hit.current && (
        <span className="palette__meta">
          <Check size={14} aria-hidden="true" />
          <span className="visually-hidden">, current</span>
        </span>
      )}
    </>
  );
}

type OptionsProps = {
  listId: string;
  hits: readonly Hit[];
  active: number;
  onActive: (index: number) => void;
  onRun: (hit: Hit) => void;
};

function Options({ listId, hits, active, onActive, onRun }: OptionsProps) {
  const firstAction = hits.findIndex((hit) => hit.kind === 'action');
  const section = (index: number, hit: Hit) => {
    if (hit.kind === 'session' && index === 0) return 'Sessions';
    return index === firstAction ? 'Actions' : null;
  };
  return (
    <ul id={listId} className="palette__list" role="listbox" aria-label="Sessions and actions">
      {hits.map((hit, index) => {
        const heading = section(index, hit);
        return (
          <li key={hit.key} role="presentation">
            {heading && <p className="palette__section" aria-hidden="true">{heading}</p>}
            <div
              id={`${listId}-${index}`}
              className="palette__option"
              role="option"
              aria-selected={index === active}
              data-kind={hit.kind}
              onMouseMove={() => index !== active && onActive(index)}
              onClick={() => onRun(hit)}
            >
              {hit.kind === 'session' ? <SessionOption hit={hit} /> : <ActionOption hit={hit} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function useHits(query: string): Hit[] {
  const ordered = useOrderedSessions();
  const known = useStationIndex((state) => state.known);
  const theme = usePrefs((state) => state.theme);
  const look = usePrefs((state) => state.look);
  const batchRuns = useSessions((state) => state.filters.programmatic);
  const onNetwork = useLocation().pathname === '/';
  const notify = useNotifyStatus();
  const session = useSessionActions((state) => state.actions);
  const autoSummary = useSettings((state) => state.autoSummary);
  const builds = useSettings((state) => state.builds);
  const ready = useSessions((state) => readyIds(state.entries, state.filters).length);
  // Asked for each time the palette opens: the setting can also be changed in the state file.
  useEffect(() => void useSettings.getState().load(), []);

  useEffect(() => {
    const wanted = sessionsToPeek(query, ordered);
    if (wanted.length === 0) return;
    const timer = setTimeout(() => void useStationIndex.getState().peek(wanted), PEEK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, ordered]);

  return useMemo(
    () => [...sessionHits(query, ordered, known), ...actionHits(query, { theme, look, batchRuns, onNetwork, notify, session, autoSummary, builds, ready })],
    [query, ordered, known, theme, look, batchRuns, onNetwork, notify, session, autoSummary, builds, ready],
  );
}

/** Opens the dialog modally for as long as it is mounted, and hands focus back to the opener afterwards. */
function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    // jsdom has no showModal; the attribute keeps the dialog rendered there.
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    input.current?.focus();
    return () => {
      if (el.open && typeof el.close === 'function') el.close();
      const opener = usePalette.getState().opener;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return { dialog, input };
}

function PaletteDialog() {
  const listId = useId();
  const { dialog, input } = useModal();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const hits = useHits(query);
  const run = useRun();
  const hide = usePalette((state) => state.hide);
  const current = Math.min(active, hits.length - 1);

  useEffect(() => {
    document.getElementById(`${listId}-${current}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [listId, current]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const move = (to: number) => {
      event.preventDefault();
      if (hits.length > 0) setActive((to + hits.length) % hits.length);
    };
    if (event.key === 'ArrowDown') move(current + 1);
    else if (event.key === 'ArrowUp') move(current - 1);
    else if (event.key === 'Home' && query === '') move(0);
    else if (event.key === 'End' && query === '') move(hits.length - 1);
    else if (event.key === 'Enter') {
      event.preventDefault();
      const hit = hits[current];
      if (hit) run(hit);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
  };
  // A press on the backdrop lands on the dialog element itself.
  const onBackdrop = (event: ReactMouseEvent) => {
    if (event.target === dialog.current) hide();
  };

  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-label="Search sessions and actions"
      onKeyDown={onKeyDown}
      onMouseDown={onBackdrop}
      onCancel={(event) => {
        event.preventDefault();
        hide();
      }}
    >
      <div className="palette__field">
        <Search size={16} aria-hidden="true" />
        <input
          ref={input}
          className="palette__input"
          type="text"
          role="combobox"
          aria-label="Search sessions and actions"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={hits.length > 0 ? `${listId}-${current}` : undefined}
          placeholder="Find a session by title, project or turn"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
      </div>
      {hits.length > 0
        ? <Options listId={listId} hits={hits} active={current} onActive={setActive} onRun={run} />
        : <p className="palette__none" role="status">Nothing matches “{query.trim()}”. Try part of a title, a project name, or a word from a turn.</p>}
      <p className="palette__hints" aria-hidden="true">
        <span><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
        <span><Kbd>Enter</Kbd> open</span>
        <span><Kbd>Esc</Kbd> close</span>
      </p>
    </dialog>
  );
}

/** Mounted once in the shell. Renders nothing until opened. */
export function Palette() {
  const open = usePalette((state) => state.open);
  usePaletteShortcut();
  return open ? <PaletteDialog /> : null;
}

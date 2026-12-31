import { Fish, Plus } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { lastSessionOpened } from '../state/last-session';
import { type SessionGroup, useGroupedSessions, useSessions } from '../state/sessions';
import { focusKeepsKeys } from '../ui/keys';
import { Button } from '../ui/Button';
import { Kbd } from '../ui/Kbd';
import { PaletteTrigger } from '../ui/PaletteTrigger';
import { Skeleton } from '../ui/Skeleton';
import { EmptyNetwork } from './EmptyNetwork';
import { Filters } from './Filters';
import { GroupHeading } from './GroupHeading';
import { NewSession } from './NewSession';
import { NotifyToggle } from './NotifyToggle';
import { RowFlow } from './RowFlow';
import { SessionRow } from './SessionRow';
import { ROW_LINE_MAX_WIDTH } from './line-geometry';
import './network.css';
import './network-states.css';
import { useNetworkKeys } from './use-network-keys';

const SKELETON_TITLES = ['62%', '48%', '70%', '40%', '56%', '66%'];

function SkeletonRows() {
  return (
    <ul className="network__skeleton" aria-busy="true" aria-label="Loading sessions">
      {SKELETON_TITLES.map((width, i) => (
        <li key={width} className="session-row">
          <div className="session-row__block">
            <Skeleton width={width} height={14} />
            <Skeleton width="38%" height={10} />
          </div>
          <div className="session-row__line">
            <Skeleton width={`${50 + ((i * 17) % 45)}%`} height={2} />
          </div>
          <div className="session-row__standing">
            <Skeleton width={`${55 + ((i * 13) % 35)}%`} height={12} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function LoadFailed({ message }: { message: string }) {
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    setRetrying(true);
    void useSessions.getState().load().finally(() => setRetrying(false));
  };
  return (
    <div className="network__notice" role="alert">
      <h2>Your sessions could not be loaded</h2>
      <p>{message} Atrium reads them from its local server; check that it is still running in your terminal.</p>
      <Button onClick={retry} loading={retrying}>Try again</Button>
    </div>
  );
}

function NothingMatches() {
  const clear = () => void useSessions.getState().setFilters({ project: null, programmatic: false, archived: false });
  return (
    <div className="network__notice">
      <p>No sessions match these filters.</p>
      <Button onClick={clear}>Clear filters</Button>
    </div>
  );
}

/** How long after a filter change the list is still the owner's doing (the refetch it starts lands within this). */
const FILTER_QUIET_MS = 1200;

/**
 * False from the moment the filters change until the list has settled. Rows
 * that come and go because the owner filtered are not sessions changing
 * state, so they are not shown moving.
 */
function useFiltersSettled(): boolean {
  const filters = useSessions((state) => state.filters);
  const [seen, setSeen] = useState(filters);
  const [settled, setSettled] = useState(true);
  if (seen !== filters) {
    setSeen(filters);
    setSettled(false);
  }
  useEffect(() => {
    if (settled) return;
    const timer = setTimeout(() => setSettled(true), FILTER_QUIET_MS);
    return () => clearTimeout(timer);
  }, [settled, filters]);
  return settled;
}

/**
 * On return from a session, focus goes back to that session's row (once, when
 * the rows are there), unless the owner has already put focus somewhere.
 */
function useReturnFocus(current: string | null): void {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || current === null) return;
    done.current = true;
    if (current !== lastSessionOpened() || focusKeepsKeys() || document.activeElement !== document.body) return;
    const link = document.querySelector<HTMLElement>(`[data-session="${CSS.escape(current)}"] [data-row-link]`);
    link?.focus({ preventScroll: true });
    link?.closest<HTMLElement>('[data-session]')?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);
}

type GroupsProps = { groups: SessionGroup[]; current: string | null; onActive: (id: string) => void };

/** Clears the group in one go: nothing leaves Ready for you by itself. */
function QuietGroup({ group }: { group: SessionGroup }) {
  const [moving, setMoving] = useState(false);
  const move = () => {
    setMoving(true);
    void useSessions.getState().moveToQuiet(group.entries.map((entry) => entry.id)).finally(() => setMoving(false));
  };
  return (
    <Button variant="quiet" size="sm" loading={moving} onClick={move}>
      {group.entries.length === 1 ? 'Move to Quiet' : 'Move all to Quiet'}
    </Button>
  );
}

function Groups({ groups, current, onActive }: GroupsProps) {
  return (
    <>
      {groups.map((group) => (
        <section key={group.attention} className="network__group" aria-labelledby={`group-${group.attention}`}>
          <GroupHeading
            id={`group-${group.attention}`}
            attention={group.attention}
            count={group.entries.length}
            {...(group.attention === 'ready' && { action: <QuietGroup group={group} /> })}
          />
          <ul className="network__rows">
            {group.entries.map((entry) => (
              <SessionRow key={entry.id} entry={entry} active={entry.id === current} onActive={onActive} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** The home surface: every session as a line, grouped by what it needs from the owner. */
export function Network() {
  const loaded = useSessions((state) => state.loaded);
  const loadError = useSessions((state) => state.loadError);
  const stale = useSessions((state) => state.connection === 'down' || (state.loaded && state.loadError !== null));
  const total = useSessions((state) => Object.keys(state.entries).length);
  const groups = useGroupedSessions();
  const [creating, setCreating] = useState(false);
  // Coming back from a session, its row is where the list's focus resumes.
  const [activeId, setActiveId] = useState<string | null>(lastSessionOpened);
  const newSlot = useRef<HTMLDivElement>(null);
  const projectFilter = useRef<HTMLSelectElement>(null);

  const order = groups.flatMap((group) => group.entries.map((entry) => entry.id));
  const flowOrder = groups.map((group) => `${group.attention}:${group.entries.map((entry) => entry.id).join(',')}`).join('|');
  const settled = useFiltersSettled();
  const current = activeId !== null && order.includes(activeId) ? activeId : (order[0] ?? null);
  const openNew = useCallback(() => setCreating(true), []);
  // The command palette's "New session" arrives here as navigation state.
  const intent = (useLocation().state as { newSession?: number } | null)?.newSession;
  useEffect(() => {
    if (intent !== undefined) setCreating(true);
  }, [intent]);
  const closeNew = useCallback(() => {
    setCreating(false);
    newSlot.current?.querySelector('button')?.focus();
  }, []);
  useNetworkKeys({ order, current, onNew: openNew, onFilter: () => projectFilter.current?.focus() });
  useReturnFocus(loaded ? current : null);

  const body = !loaded
    ? loadError ? <LoadFailed message={loadError.message} /> : <SkeletonRows />
    : groups.length > 0
      ? <Groups groups={groups} current={current} onActive={setActiveId} />
      : total === 0 ? <EmptyNetwork onNew={openNew} /> : <NothingMatches />;

  return (
    <div
      className="network"
      data-stale={stale ? 'true' : undefined}
      style={{ '--line-col': `${ROW_LINE_MAX_WIDTH}px` } as CSSProperties}
    >
      <header className="topbar">
        <h1 className="topbar__wordmark">Atrium</h1>
        <Filters projectRef={projectFilter} />
        {stale && <span className="topbar__stale" title="The server is unreachable; this is the last data received.">Stale</span>}
        <div className="topbar__search">
          <Link className="btn btn--icon" data-variant="quiet" data-size="md" to="/pond" aria-label="The pond: your sessions as koi" title="The pond: your sessions as koi">
            <Fish size={16} aria-hidden="true" />
          </Link>
          <NotifyToggle />
          <PaletteTrigger />
        </div>
        {/* Button takes no ref, so the slot finds it when focus has to come back. */}
        <div className="topbar__new" ref={newSlot}>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} aria-hidden="true" />}
            aria-expanded={creating}
            aria-keyshortcuts="n"
            onClick={creating ? closeNew : openNew}
          >
            New session
            <Kbd>n</Kbd>
          </Button>
        </div>
      </header>
      {creating && <NewSession onClose={closeNew} />}
      <div className="network__scroll">
        <RowFlow order={flowOrder} enabled={settled}>{body}</RowFlow>
      </div>
    </div>
  );
}

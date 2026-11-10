/**
 * The session rail: every other session as a state mark down the far left of
 * the Session view, in the Network's order, one click away. The open session
 * is ringed. `⌥↑` / `⌥↓` step through the same list.
 */
import type { SessionEntry } from '@shared/schema';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { type SessionFilters, groupEntries, useSessions } from '../state/sessions';
import { PaletteTrigger } from '../ui/PaletteTrigger';
import { StateMark, attentionLabel } from '../ui/StateMark';
import { type AnchorRect, placePopover } from '../ui/popover-position';
import { focusKeepsKeys } from '../ui/keys';
import { plural } from './format';
import './rail.css';

/** The rail's own view of the index: every project, never batch runs or archived sessions, whatever the Network shows. */
const RAIL_FILTERS: SessionFilters = { project: null, programmatic: false, archived: false };
const MAX_COUNT = 9;

type RailItem = { entry: SessionEntry; startsGroup: boolean };

function useRailItems(): RailItem[] {
  const entries = useSessions((state) => state.entries);
  return useMemo(
    () => groupEntries(entries, RAIL_FILTERS).flatMap((group, groupIndex) => group.entries.map(
      (entry, index) => ({ entry, startsGroup: index === 0 && groupIndex > 0 }),
    )),
    [entries],
  );
}

/** `⌥↑` / `⌥↓`: previous and next session on the rail. Not while typing, where ⌥-arrows move the caret, nor over a dialog. */
function useRailKeys(order: readonly string[], currentId: string): void {
  const navigate = useNavigate();
  const latest = useRef({ order, currentId });
  latest.current = { order, currentId };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (step === 0 || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.defaultPrevented || focusKeepsKeys(event.target)) return;
      const { order: ids, currentId: from } = latest.current;
      const at = ids.indexOf(from);
      const to = at < 0 ? (step > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, at + step));
      const next = ids[to];
      event.preventDefault();
      if (next !== undefined && next !== from) navigate(`/s/${next}`);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navigate]);
}

type TipProps = { id: string; entry: SessionEntry; anchor: AnchorRect };

/** A tooltip like the Line's station tip: never takes focus or pointer events. */
function RailTip({ id, entry, anchor }: TipProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const placed = placePopover(anchor, size, viewport, 'right-start');
    setPosition({ left: placed.left, top: placed.top });
  }, [anchor, entry]);
  const style = position ?? { left: 0, top: 0, visibility: 'hidden' as const };
  return createPortal(
    <div ref={ref} id={id} role="tooltip" className="ses-rail-tip" style={style}>
      <p className="ses-rail-tip__title">{entry.title}</p>
      <p className="ses-rail-tip__meta">
        <span className="mono">{entry.project}</span>
        <span className="ses-rail-tip__dot" aria-hidden="true" />
        <span>{attentionLabel(entry.attention)}</span>
        {entry.unseenStations > 0 && (
          <>
            <span className="ses-rail-tip__dot" aria-hidden="true" />
            <span className="ses-rail-tip__unseen">{plural(entry.unseenStations, 'unseen turn')}</span>
          </>
        )}
      </p>
      {entry.standing.trim() !== '' && <p className="ses-rail-tip__standing">{entry.standing}</p>}
    </div>,
    document.body,
  );
}

type MarkProps = {
  entry: SessionEntry;
  current: boolean;
  tipId: string | undefined;
  onTip: (entry: SessionEntry | null, element?: HTMLElement) => void;
};

function RailMark({ entry, current, tipId, onTip }: MarkProps) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (current) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);
  const unseen = entry.attention === 'needs_you' ? entry.unseenStations : 0;
  const show = () => onTip(entry, ref.current ?? undefined);
  const hide = () => onTip(null);
  return (
    <Link
      ref={ref}
      to={`/s/${entry.id}`}
      className="ses-rail__mark"
      data-rail-mark={entry.id}
      aria-label={`${entry.title} — ${attentionLabel(entry.attention)}`}
      aria-current={current ? 'page' : undefined}
      aria-describedby={tipId}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      <StateMark attention={entry.attention} decorative />
      {unseen > 0 && (
        <span className="ses-rail__count num" data-rail-count>{unseen > MAX_COUNT ? `${MAX_COUNT}+` : unseen}</span>
      )}
    </Link>
  );
}

/** The same short run of line as the favicon: a bend and a ring. */
function HomeMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M2 14.5h6v-8h3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="14.5" cy="6.5" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function Rail() {
  const { id: currentId = '' } = useParams();
  const items = useRailItems();
  const tipId = useId();
  const [tip, setTip] = useState<{ id: string; anchor: AnchorRect } | null>(null);
  useRailKeys(items.map((item) => item.entry.id), currentId);

  const onTip = (entry: SessionEntry | null, element?: HTMLElement) => {
    if (!entry || !element) return setTip(null);
    const { left, top, width, height } = element.getBoundingClientRect();
    setTip({ id: entry.id, anchor: { left, top, width, height } });
  };
  const tipped = tip ? items.find((item) => item.entry.id === tip.id)?.entry : undefined;

  return (
    <nav className="ses-rail" aria-label="Sessions">
      <div className="ses-rail__top">
        <Link className="ses-rail__home" to="/" aria-label="Network" title="Network (g h)">
          <HomeMark />
        </Link>
        <PaletteTrigger compact />
      </div>
      <ul className="ses-rail__list" onScroll={() => setTip(null)}>
        {items.map(({ entry, startsGroup }) => (
          <li key={entry.id} className="ses-rail__item" data-group-start={startsGroup ? 'true' : undefined}>
            <RailMark
              entry={entry}
              current={entry.id === currentId}
              tipId={tip?.id === entry.id ? tipId : undefined}
              onTip={onTip}
            />
          </li>
        ))}
      </ul>
      {tip && tipped && <RailTip id={tipId} entry={tipped} anchor={tip.anchor} />}
    </nav>
  );
}

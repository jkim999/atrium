/**
 * The small panel shown while a station is hovered or focused: its turn number
 * and outcome, and — when the station's details are known — its label, prompt
 * and activity. A tooltip, not a dialog: it never takes focus or pointer events.
 */
import type { Activity, Station, StationMark } from '@shared/schema';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type AnchorRect, placePopover } from '../ui/popover-position';

const OUTCOME_WORDS: Record<StationMark['outcome'], string> = {
  done: 'done', running: 'running', waiting: 'waiting for you', error: 'stopped on an error', interrupted: 'interrupted',
};

const ACTIVITY_NOUNS: ReadonlyArray<[keyof Activity, string, string]> = [
  ['edits', 'edit', 'edits'],
  ['commands', 'command', 'commands'],
  ['reads', 'read', 'reads'],
  ['searches', 'search', 'searches'],
  ['agents', 'agent', 'agents'],
  ['errors', 'error', 'errors'],
];

/** "3 edits", "1 error" — only the kinds of activity that happened. */
export function activityParts(activity: Activity): string[] {
  return ACTIVITY_NOUNS.filter(([key]) => activity[key] > 0).map(
    ([key, one, many]) => `${activity[key]} ${activity[key] === 1 ? one : many}`,
  );
}

export type StationTipProps = {
  id: string;
  mark: StationMark;
  unseen: boolean;
  station?: Station;
  /** Viewport rect of the station the tip belongs to. */
  anchor: AnchorRect;
};

type Position = { left: number; top: number };

export function StationTip({ id, mark, unseen, station, anchor }: StationTipProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Position | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    // Centre over the station: hand the placer an anchor as wide as the tip.
    const centred = { ...anchor, left: anchor.left + anchor.width / 2 - size.width / 2, width: size.width };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const placed = placePopover(centred, size, viewport, 'top-start');
    setPosition({ left: placed.left, top: placed.top });
  }, [anchor, station]);

  const activity = station ? activityParts(station.activity) : [];
  const showPrompt = station !== undefined && station.prompt.trim() !== '' && station.prompt !== station.label;
  const style = position ? position : { left: 0, top: 0, visibility: 'hidden' as const };

  return createPortal(
    <div ref={ref} id={id} role="tooltip" className="station-tip" style={style}>
      <p className="station-tip__meta num">
        Turn {mark.index + 1} · {OUTCOME_WORDS[mark.outcome]}
        {unseen && <span className="station-tip__unseen"> · not seen yet</span>}
      </p>
      {station && <p className="station-tip__label">{station.label}</p>}
      {showPrompt && <p className="station-tip__prompt">{station.prompt}</p>}
      {activity.length > 0 && <p className="station-tip__activity num">{activity.join(' · ')}</p>}
    </div>,
    document.body,
  );
}

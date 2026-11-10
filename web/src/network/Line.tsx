/**
 * The Line: a session drawn as a transit line with a station per turn. What the
 * owner has not seen is drawn in amber after the seen marker.
 *
 * Structure (see the W2 report for the full addressing table):
 *   .line[data-line][data-size][data-attention]
 *     .line__scroll[data-line-scroll]         scrolls horizontally at full size only
 *       .line__track                          positioned box, sized by the layout
 *         .line__count                        "+8" when older stations are collapsed
 *         svg.line__svg                       segments, origin cap, seen notch, glyphs
 *         [role=group]                        the seen marker label and one button per station
 *         .line__readout                      elapsed time and tool count while running
 */
import type { Attention, Station, StationMark } from '@shared/schema';
import { Fragment, type KeyboardEvent, type RefObject, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LineArt } from './LineArt';
import { StationTip } from './StationTip';
import {
  LABEL_ROW_HEIGHT, LINE_HEIGHT, type LineLayout, type PlacedStation, formatElapsed, layoutLine, visibleMarks,
} from './line-geometry';
import { useLineFx } from './line-motion';
import './line.css';
import { secondTicker, useNow } from './ticker';

export type LineProps = {
  marks: StationMark[];
  /** Stations in the whole session; more than `marks.length` shows the origin count. */
  total: number;
  attention: Attention;
  running?: { startedAt: number; toolCalls: number };
  /** `row`: last ≤ 12 stations, never scrolls. `full`: every station, scrolls, labelled. */
  size: 'row' | 'full';
  /** Details for labels and the hover tip, matched to marks by uuid. */
  stations?: Station[];
  onStation?: (uuid: string) => void;
  /** The station whose turn is being read. */
  activeUuid?: string;
  /**
   * A name for this line that outlives the element (a Network row is remounted
   * when its session changes group), so a change that lands with the move is
   * still shown as a change. Unique among lines on screen.
   */
  memory?: string;
};

type Tip = { uuid: string; anchor: { left: number; top: number; width: number; height: number } };

const LABEL_TOP = LINE_HEIGHT + 4;
/** Kept clear on each side of the active station when scrolling it into view. */
const ACTIVE_MARGIN = 64;

function ariaLabel(mark: StationMark, station: Station | undefined): string {
  const turn = `Turn ${mark.index + 1}`;
  return station ? `${turn}: ${station.label}, ${mark.outcome}` : `${turn}, ${mark.outcome}`;
}

type ReadoutProps = { startedAt: number; toolCalls: number; x: number; compact: boolean };

/** Elapsed time and tool count beside the running station. A row has room for the number only. */
function Readout({ startedAt, toolCalls, x, compact }: ReadoutProps) {
  const now = useNow(secondTicker);
  const noun = toolCalls === 1 ? 'tool' : 'tools';
  return (
    <span className="line__readout num" data-readout="" style={{ left: x }} title={`${toolCalls} ${noun} used this turn`}>
      <span data-elapsed="">{formatElapsed(now - startedAt)}</span>
      <span className="line__readout-tools">
        <span className="line__readout-sep"> · </span>
        {toolCalls}
        <span className={compact ? 'visually-hidden' : 'line__readout-noun'}>{` ${noun}`}</span>
      </span>
    </span>
  );
}

/** Keep the end of a full line in view, and the active station once there is one. */
function useLineScroll(layout: LineLayout, size: LineProps['size'], activeUuid: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const count = layout.stations.length;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && size === 'full') el.scrollLeft = el.scrollWidth;
  }, [size, count]);

  useLayoutEffect(() => {
    const el = ref.current;
    const active = layout.stations.find((placed) => placed.mark.uuid === activeUuid);
    if (!el || !active || size !== 'full' || el.clientWidth === 0) return;
    const min = active.x + ACTIVE_MARGIN - el.clientWidth;
    const max = Math.max(0, active.x - ACTIVE_MARGIN);
    if (el.scrollLeft < min) el.scrollLeft = min;
    else if (el.scrollLeft > max) el.scrollLeft = max;
  }, [layout, size, activeUuid]);

  // After both adjustments above, and again whenever the room changes.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || size !== 'full') return;
    markEdges(el);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => markEdges(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [layout, size, activeUuid]);

  return ref;
}

/**
 * Marks which ends of a scrolled line have more turns out of view, so the
 * stylesheet can fade that edge: a label cut by the edge reads as a broken
 * label, a faded one as a line that goes on. Written to the element directly;
 * scrolling must not re-render the line.
 */
function markEdges(el: HTMLElement | null): void {
  if (!el) return;
  const more = el.scrollWidth - el.clientWidth;
  el.toggleAttribute('data-more-start', more > 1 && el.scrollLeft > 1);
  el.toggleAttribute('data-more-end', more > 1 && el.scrollLeft < more - 1);
}

/**
 * The width the line has to draw in, measured before first paint and kept up to
 * date, so a labelled line can spread its stations to fit (see `LABEL_STEPS`).
 */
function useRoom(wanted: boolean): [number | undefined, RefObject<HTMLDivElement | null>] {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    // The line is as wide as what it draws; the room is what its container gives it.
    const el = ref.current?.parentElement;
    if (!wanted || !el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const inner = el.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
      setRoom(inner > 0 ? Math.floor(inner) : undefined);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [wanted]);
  return [wanted ? room : undefined, ref];
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>): void {
  const all = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-station]') ?? [])];
  const at = all.indexOf(event.currentTarget);
  const targets: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 };
  const next = all[targets[event.key] ?? -1];
  // At either end the key is left alone, so a surrounding view can take it.
  if (!next || next === event.currentTarget) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

type StationButtonProps = {
  placed: PlacedStation;
  station: Station | undefined;
  active: boolean;
  tabbable: boolean;
  describedBy: string | undefined;
  /** Top of the label, or null when this line draws no labels. */
  labelTop: number | null;
  labelWidth: number;
  labelWrap: boolean;
  onPick: (uuid: string) => void;
  onShow: (uuid: string, el: HTMLElement) => void;
  onHide: () => void;
};

function StationButton(props: StationButtonProps) {
  const { placed, station, active, labelTop, labelWidth, labelWrap, onShow, onHide } = props;
  const { mark, x, glyph, unseen, terminal } = placed;
  return (
    <button
      type="button"
      className="line__station"
      style={{ left: x }}
      data-station={mark.uuid}
      data-index={mark.index}
      data-outcome={mark.outcome}
      data-kind={mark.kind}
      data-glyph={glyph}
      data-unseen={unseen ? 'true' : undefined}
      data-terminal={terminal ? 'true' : undefined}
      data-active={active ? 'true' : undefined}
      aria-label={ariaLabel(mark, station)}
      aria-current={active ? 'step' : undefined}
      aria-describedby={props.describedBy}
      tabIndex={props.tabbable ? 0 : -1}
      onClick={() => props.onPick(mark.uuid)}
      onFocus={(event) => onShow(mark.uuid, event.currentTarget)}
      onBlur={onHide}
      onPointerEnter={(event) => onShow(mark.uuid, event.currentTarget)}
      onPointerLeave={onHide}
      onKeyDown={(event) => (event.key === 'Escape' ? onHide() : moveFocus(event))}
    >
      {labelTop !== null && station && (
        <span className="line__label" data-wrap={labelWrap ? '' : undefined} style={{ top: labelTop, width: labelWidth }} title={station.label}>
          {station.label}
        </span>
      )}
    </button>
  );
}

function SeenMarker({ x }: { x: number }) {
  return (
    <span
      className="line__seen"
      data-seen-marker=""
      role="img"
      aria-label="You left here"
      title="You left here"
      style={{ left: x }}
    />
  );
}

function labelTopFor(layout: LineLayout, i: number): number | null {
  if (layout.labelRows === 0) return null;
  return LABEL_TOP + (layout.labelWrap ? 0 : (i % 2) * LABEL_ROW_HEIGHT);
}

export function Line({ marks, total, attention, running, size, stations, onStation, activeUuid, memory }: LineProps) {
  const tipId = useId();
  const [tip, setTip] = useState<Tip | null>(null);
  const labelled = stations !== undefined && stations.length > 0;
  const [room, roomRef] = useRoom(size === 'full' && labelled);
  const layout = useMemo(
    () => layoutLine({ marks: visibleMarks(marks, size), total, attention, size, running: running !== undefined, labelled, room }),
    [marks, total, attention, size, running, labelled, room],
  );
  const details = useMemo(() => new Map((stations ?? []).map((s) => [s.uuid, s])), [stations]);
  const scrollRef = useLineScroll(layout, size, activeUuid);
  const { fx, reduced } = useLineFx(layout, memory);

  const last = layout.stations[layout.stations.length - 1];
  const hasActive = layout.stations.some((placed) => placed.mark.uuid === activeUuid);
  const tabStop = size === 'row' ? null : hasActive ? activeUuid : last?.mark.uuid;
  const tipped = tip ? layout.stations.find((placed) => placed.mark.uuid === tip.uuid) : undefined;
  const height = LINE_HEIGHT + (layout.labelRows > 0 ? 4 + layout.labelRows * LABEL_ROW_HEIGHT : 0);

  const show = (uuid: string, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    setTip({ uuid, anchor: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } });
  };
  const hide = () => setTip(null);

  return (
    <div ref={roomRef} className="line" data-line="" data-size={size} data-attention={attention} data-motion={reduced ? 'reduced' : 'full'}>
      <div className="line__scroll" data-line-scroll="" ref={scrollRef} onScroll={(event) => { hide(); markEdges(event.currentTarget); }}>
        <div className="line__track" style={{ width: layout.width, height }}>
          {layout.hidden > 0 && (
            <span className="line__count num" data-origin-count="" style={{ width: layout.countWidth }}>
              +{layout.hidden}
              <span className="visually-hidden"> earlier turns</span>
            </span>
          )}
          <LineArt layout={layout} activeUuid={activeUuid} fx={fx} />
          <div className="line__stations" role="group" aria-label="Turns">
            {layout.stations.map((placed, i) => (
              <Fragment key={placed.mark.uuid}>
                {i === layout.firstUnseen && layout.markerX !== null && <SeenMarker x={layout.markerX} />}
                <StationButton
                  placed={placed}
                  station={details.get(placed.mark.uuid)}
                  active={placed.mark.uuid === activeUuid}
                  tabbable={placed.mark.uuid === tabStop}
                  describedBy={tip?.uuid === placed.mark.uuid ? tipId : undefined}
                  labelTop={labelTopFor(layout, i)}
                  labelWidth={layout.labelWidth}
                  labelWrap={layout.labelWrap}
                  onPick={(uuid) => onStation?.(uuid)}
                  onShow={show}
                  onHide={hide}
                />
              </Fragment>
            ))}
          </div>
          {running && (
            <Readout
              startedAt={running.startedAt}
              toolCalls={running.toolCalls}
              x={layout.readoutX}
              compact={size === 'row'}
            />
          )}
        </div>
      </div>
      {tip && tipped && (
        <StationTip
          id={tipId}
          mark={tipped.mark}
          unseen={tipped.unseen}
          station={details.get(tipped.mark.uuid)}
          anchor={tip.anchor}
        />
      )}
    </div>
  );
}

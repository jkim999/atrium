import type { Brief, Station, TimelineItem } from '@shared/schema';
import { ArrowDown } from 'lucide-react';
import {
  type ReactNode, type Ref, type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { StationDivider } from './StationDivider';
import { useLive, useSettleOnCollapse } from './conversation-motion';
import './conversation.css';
import { useNow } from './format';
import { type Block, type StationGroup, groupItems } from './groups';
import { AssistantText } from './items/AssistantText';
import { CanvasToolChip } from './items/CanvasToolChip';
import { Notice } from './items/Notice';
import { QuestionRecord } from './items/QuestionRecord';
import { Thinking } from './items/Thinking';
import { ToolRun } from './items/ToolRun';
import { UserItem } from './items/UserItem';
import { type TurnState, turnStateOf } from './items/turn-state';
import { stationLabel } from './model';

export type ConversationHandle = {
  /** Scrolls to a station's divider and flashes it. False when that turn is not loaded. */
  scrollToStation(uuid: string): boolean;
  /** Moves to the previous (-1) or next (1) station divider from the current scroll position. */
  step(direction: -1 | 1): void;
  jumpToLatest(): void;
};

export type ConversationProps = {
  items: TimelineItem[];
  brief: Brief;
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  /** The session is running a turn right now (the index entry says so); only then can the last turn's calls still return. */
  active?: boolean;
  /** Rendered after the last turn, inside the scroll area: the cards that block the session. */
  children?: ReactNode;
  /** How many of those cards have been settled into one-line records. */
  settled?: number;
  ref?: Ref<ConversationHandle>;
};

const NEAR_BOTTOM_PX = 48;
const FLASH_MS = 1400;

function renderBlock(block: Block, turn: TurnState) {
  if (block.kind === 'tools') return <ToolRun key={block.id} items={block.items} turn={turn} />;
  if (block.kind === 'question') return <QuestionRecord key={block.item.id} item={block.item} turn={turn} />;
  if (block.kind === 'prompt') return <UserItem key={block.item.id} item={block.item} />;
  if (block.kind === 'thinking') return <Thinking key={block.id} texts={block.texts} />;
  if (block.kind === 'canvas') return <CanvasToolChip key={block.item.id} item={block.item} />;
  const item = block.item;
  if (item.type === 'assistant_text') return <AssistantText key={item.id} text={item.text} streaming={item.streaming} />;
  return <Notice key={item.id} level={item.level} text={item.text} />;
}

/** The label earns its place only when it says something the prompt beneath it does not. */
function dividerLabel(station: Station | undefined, brief: Brief, group: StationGroup): string | null {
  if (!station) return null;
  const label = stationLabel(station, brief);
  const prompt = group.blocks.find((b) => b.kind === 'prompt');
  if (station.kind === 'canvas' || prompt?.kind !== 'prompt' || prompt.item.kind === 'canvas') return label;
  const stem = label.replace(/…$/, '').trim().toLowerCase();
  return prompt.item.text.replace(/\s+/g, ' ').trim().toLowerCase().startsWith(stem) ? null : label;
}

function firstAt(group: StationGroup): number {
  const block = group.blocks[0];
  if (!block) return 0;
  if (block.kind === 'tools') return block.items[0]?.at ?? 0;
  return block.kind === 'thinking' ? 0 : block.item.at;
}

function turnName(station: Station | undefined, group: StationGroup): string | undefined {
  if (station) return `Turn ${station.index + 1}`;
  return group.pending ? 'Queued turn' : undefined;
}

/** Keeps the view pinned to the newest content until the owner scrolls away, and steady when older pages arrive. */
function useStickToBottom(firstId: string | undefined) {
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const [away, setAway] = useState(false);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (anchor.current) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height);
      anchor.current = null;
    }
  }, [firstId]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  });

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    stuck.current = atBottom;
    setAway(!atBottom);
  };
  const holdPlace = () => {
    const el = scroller.current;
    if (el) anchor.current = { height: el.scrollHeight, top: el.scrollTop };
  };
  /** Let go of the bottom to show something further up. With nothing below the fold there is nowhere to jump back to. */
  const release = () => {
    const el = scroller.current;
    const scrollable = el !== null && el.scrollHeight - el.clientHeight >= NEAR_BOTTOM_PX;
    stuck.current = !scrollable;
    setAway(scrollable);
  };
  const jump = () => {
    const el = scroller.current;
    stuck.current = true;
    setAway(false);
    if (el) el.scrollTop = el.scrollHeight;
  };
  return { scroller, away, onScroll, holdPlace, release, jump };
}

/** Station-to-station movement inside the scroll area, with a brief flash on arrival. */
function useStationNav(scroller: RefObject<HTMLDivElement | null>, release: () => void, jump: () => void) {
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  const dividers = () => [...(scroller.current?.querySelectorAll<HTMLElement>('[data-station]') ?? [])];
  const goTo = (target: HTMLElement) => {
    release();
    target.scrollIntoView?.({ block: 'start' });
    setFlash(target.dataset.station ?? null);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  };
  const handle: ConversationHandle = {
    scrollToStation(uuid) {
      const target = dividers().find((el) => el.dataset.station === uuid);
      if (target) goTo(target);
      return target !== undefined;
    },
    step(direction) {
      const top = scroller.current?.getBoundingClientRect().top ?? 0;
      const all = dividers();
      const offsets = all.map((el) => el.getBoundingClientRect().top - top);
      const at = direction === 1 ? offsets.findIndex((y) => y > 4) : offsets.findLastIndex((y) => y < -4);
      const target = all[at];
      if (target) goTo(target);
      else if (direction === 1) jump();
    },
    jumpToLatest: jump,
  };
  return { flash, handle };
}

type TurnProps = {
  group: StationGroup; station: Station | undefined; brief: Brief; now: number; flash: boolean; state: TurnState;
};

function Turn({ group, station, brief, now, flash, state }: TurnProps) {
  const headed = station !== undefined || group.blocks[0]?.kind === 'prompt';
  return (
    <section className="ses-turn" aria-label={turnName(station, group)}>
      {headed && (
        <StationDivider
          uuid={group.stationUuid}
          station={station}
          label={dividerLabel(station, brief, group)}
          at={station?.at ?? firstAt(group)}
          now={now}
          pending={group.pending}
          flash={flash}
        />
      )}
      <div className="ses-turn__body">{group.blocks.map((block) => renderBlock(block, state))}</div>
    </section>
  );
}

export function Conversation(props: ConversationProps) {
  const { items, brief, hasMore, loadingOlder, onLoadOlder, active = false, children, settled = 0, ref } = props;
  const now = useNow();
  const groups = useMemo(() => groupItems(items), [items]);
  const stations = useMemo(() => new Map(brief.stations.map((s) => [s.uuid, s])), [brief.stations]);
  const lastUuid = brief.stations.at(-1)?.uuid;
  const stateOf = (group: StationGroup): TurnState => {
    const station = group.stationUuid ? stations.get(group.stationUuid) : undefined;
    return turnStateOf(station, station?.uuid === lastUuid, active);
  };
  const { scroller, away, onScroll, holdPlace, release, jump } = useStickToBottom(items[0]?.id);
  const { flash, handle } = useStationNav(scroller, release, jump);
  useImperativeHandle(ref, () => handle);
  const column = useRef<HTMLDivElement>(null);
  const live = useLive();
  useSettleOnCollapse(scroller, column, settled);

  const loadOlder = () => {
    holdPlace();
    onLoadOlder();
  };

  return (
    <div className="ses-conv">
      <div className="ses-conv__scroll" ref={scroller} onScroll={onScroll} tabIndex={-1}>
        <div className="ses-conv__col" ref={column} data-live={live || undefined}>
          {hasMore && (
            <div className="ses-conv__older">
              <Button size="sm" variant="quiet" loading={loadingOlder} onClick={loadOlder}>Load earlier</Button>
            </div>
          )}
          {groups.length === 0 && !children && (
            <p className="ses-conv__empty">No turns yet. What you send and what Claude does will appear here, one station per turn.</p>
          )}
          {groups.map((group) => (
            <Turn
              key={group.key}
              group={group}
              station={group.stationUuid ? stations.get(group.stationUuid) : undefined}
              brief={brief}
              now={now}
              flash={flash !== null && flash === group.stationUuid}
              state={stateOf(group)}
            />
          ))}
          {children}
        </div>
      </div>
      {away && (
        <IconButton className="ses-conv__jump" variant="outline" label="Jump to latest" onClick={jump}>
          <ArrowDown size={14} aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}

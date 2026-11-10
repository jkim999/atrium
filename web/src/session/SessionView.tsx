import type { SessionDetail } from '@shared/schema';
import { SESSION_ID_RE } from '@shared/text';
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CanvasPanel } from '../canvas';
import { canvasFor, sessionSlice, useUnviewedCount } from '../state/canvas';
import { noteSessionOpened } from '../state/last-session';
import { useOpenSession } from '../state/open-session';
import { useSessions } from '../state/sessions';
import type { MissedVisual } from '../state/missed-visuals';
import { BriefPanel } from './BriefPanel';
import { BriefWaiting } from './BriefWaiting';
import { Composer } from './Composer';
import type { ConversationHandle } from './Conversation';
import { ConversationPane } from './ConversationPane';
import { Header } from './Header';
import { Rail } from './Rail';
import { SessionMissing, SessionPending } from './SessionStates';
import { SidePanel } from './SidePanel';
import { CardAnnouncer, focusFirstCard, useFocusAfterSettle } from './card-focus';
import { useCanvasArrivals } from './canvas-arrivals';
import { useSessionKeys } from './keys';
import { type SessionLinks, SessionLinksContext } from './links';
import { lastErrorNotice, lastUserPrompt, openRequests } from './model';
import { NARROW_QUERY, type PanelState, usePanel } from './panel-prefs';
import { waitingQuestion } from './question';
import './session.css';

/** How many older pages a jump to a station may load before giving up quietly. */
const MAX_PAGES_TO_FIND_A_STATION = 10;
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Finds a station's divider, paging older turns in until it is on screen or there is nothing older. */
function useStationJump(conversation: RefObject<ConversationHandle | null>) {
  const [active, setActive] = useState<string | null>(null);
  const jump = async (uuid: string) => {
    setActive(uuid);
    for (let page = 0; page <= MAX_PAGES_TO_FIND_A_STATION; page += 1) {
      if (conversation.current?.scrollToStation(uuid)) return;
      if (page === MAX_PAGES_TO_FIND_A_STATION || !useOpenSession.getState().hasMore) return;
      try {
        await useOpenSession.getState().loadOlder();
      } catch (error) {
        console.error('[session] could not load earlier turns', error);
        return;
      }
      await nextFrame();
    }
  };
  return { active, jump };
}

/**
 * `/s/:id?station=<uuid>` (a station clicked on the Network): jump to that
 * turn once, then drop the parameter so a reload does not jump again.
 */
function useStationFromLink(jump: (uuid: string) => Promise<void>): void {
  const [params, setParams] = useSearchParams();
  const requested = params.get('station');
  useEffect(() => {
    if (!requested) return;
    void jump(requested);
    const rest = new URLSearchParams(params);
    rest.delete('station');
    setParams(rest, { replace: true });
    // Runs when the link names a station; `jump` and `params` are recreated every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested]);
}

/**
 * A session opened with unseen turns opens at the first of them, not at the
 * bottom: what was missed is read downwards from there, with "Jump to latest"
 * a click away. A link that names a station wins, and a session with nothing
 * unseen opens at its newest end as before.
 */
function useOpenAtFirstUnseen(detail: SessionDetail, jump: (uuid: string) => Promise<void>): void {
  const [params] = useSearchParams();
  const linked = params.get('station') !== null;
  useEffect(() => {
    const delta = useOpenSession.getState().deltaSnapshot;
    const first = delta ? detail.brief.stations[delta.fromStation] : undefined;
    if (first && !linked) void jump(first.uuid);
    // Once, when the session is first shown; `jump` is recreated every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

type SessionSideProps = {
  detail: SessionDetail;
  panel: PanelState;
  unviewed: number;
  /** What the session waits on the owner for, shown at the top of the Brief. */
  waiting: ReactNode;
  onSend: (text: string) => Promise<void>;
  /** Opens the field for the fork's first message. */
  onFork: () => void;
  onStation: (uuid: string) => void;
  onVisual: (visual: MissedVisual) => void;
};

const logged = (what: string) => (error: unknown) => console.error(`[session] ${what} failed`, error);

/** Brief and Canvas. The canvas reports through `onSend`/`onFork` and owns its own errors beyond that. */
function SessionSide({ detail, panel, unviewed, waiting, onSend, onFork, onStation, onVisual }: SessionSideProps) {
  const deltaSnapshot = useOpenSession((state) => state.deltaSnapshot);
  const missedVisuals = useOpenSession((state) => state.missedVisuals);
  const summaryState = useOpenSession((state) => state.summaryState);
  const { entry, brief } = detail;
  return (
    <SidePanel
      panel={panel}
      unviewed={unviewed}
      brief={(
        <BriefPanel
          entry={entry}
          brief={brief}
          deltaSnapshot={deltaSnapshot}
          summaryState={summaryState}
          waiting={waiting}
          missedVisuals={missedVisuals}
          onSummary={() => void useOpenSession.getState().requestSummary()}
          onStation={onStation}
          onVisual={onVisual}
        />
      )}
      canvas={(
        <CanvasPanel
          sessionId={entry.id}
          entry={entry}
          visuals={detail.visuals}
          unreadableVisuals={detail.unreadableVisuals}
          onSend={(text) => void onSend(text).catch(logged('sending from the canvas'))}
          onFork={onFork}
        />
      )}
    />
  );
}

function SessionLayout({ detail }: { detail: SessionDetail }) {
  const { entry, brief } = detail;
  // Slices, never the whole store: the timeline items change with every streamed delta, and only
  // `ConversationPane` reads them. What this component needs from them is derived down to values
  // that stay the same from one delta to the next.
  const permissions = useOpenSession((state) => state.permissions);
  const resolutions = useOpenSession((state) => state.resolutions);
  const failure = useOpenSession((state) => lastErrorNotice(state.items));
  const retryPrompt = useOpenSession((state) => lastUserPrompt(state.items));
  const asked = useOpenSession((state) => waitingQuestion(state.items));
  const store = useOpenSession.getState(); // the actions; they never change
  const navigate = useNavigate();
  const panel = usePanel();
  const conversation = useRef<ConversationHandle>(null);
  const [renaming, setRenaming] = useState(false);
  const { active, jump } = useStationJump(conversation);
  useStationFromLink(jump);
  useOpenAtFirstUnseen(detail, jump);
  useCanvasArrivals(entry.id, panel);
  const unviewed = useUnviewedCount(entry.id);
  const links = useMemo<SessionLinks>(() => ({
    sessionId: entry.id,
    showVisual({ id, title }) {
      const visuals = sessionSlice(entry.id).visuals;
      const found = id !== null && visuals[id] ? id : Object.values(visuals).find((visual) => visual.title === title)?.id;
      if (found) canvasFor(entry.id).select(found);
      panel.setTab('canvas');
    },
    // `panel.setTab` is stable in effect: it only writes preferences.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [entry.id]);

  useSessionKeys({
    onHome: () => navigate('/'),
    onStep: (direction) => conversation.current?.step(direction),
    onTab: panel.setTab,
    onTogglePanel: panel.toggleCollapsed,
    onRename: () => setRenaming(true),
    onAnswer: focusFirstCard,
  });
  useFocusAfterSettle(Object.keys(resolutions).length);

  // A fork needs a first message, so "Continue as a fork" opens the field for it.
  const [forking, setForking] = useState(false);
  useEffect(() => setForking(false), [entry.id]);
  const fork = async (text: string) => {
    const forked = await store.fork(text);
    setForking(false);
    navigate(`/s/${forked.id}`);
  };
  const send = async (text: string) => {
    await store.send(text);
    conversation.current?.jumpToLatest();
  };
  const open = openRequests(permissions, resolutions);
  // The last turn can still return results only while something is running it or it waits on the owner.
  const turnActive = entry.running !== undefined || open.length > 0 || (entry.live === 'external' && entry.attention === 'working');
  const waiting = (
    <BriefWaiting entry={entry} brief={brief} asked={asked} open={open} onDecide={store.decide} onGoToCard={focusFirstCard} />
  );
  const mode = panel.collapsed ? 'collapsed' : panel.expanded ? 'expanded' : 'open';

  return (
    <div className="ses" data-panel={mode} style={{ '--panel-w': `${panel.width}px` } as CSSProperties}>
      <Rail />
      <Header
        entry={entry}
        brief={brief}
        activeStation={active}
        onStation={(uuid) => void jump(uuid)}
        renaming={renaming}
        onRenaming={setRenaming}
        onRename={store.rename}
        onFlags={store.setFlags}
        onMarkUnseen={store.markUnseen}
        panelCollapsed={panel.collapsed}
        unviewed={unviewed}
        onShowPanel={() => panel.setCollapsed(false)}
      />
      <section className="ses__main" aria-label="Conversation">
        <SessionLinksContext value={links}>
          <ConversationPane ref={conversation} brief={brief} active={turnActive} permissions={permissions} resolutions={resolutions} />
        </SessionLinksContext>
        <Composer
          entry={entry}
          failure={failure}
          retryPrompt={retryPrompt}
          onSend={send}
          onInterrupt={store.interrupt}
          onContinue={store.continueHere}
          onFork={fork}
          forking={forking}
          onForking={setForking}
          cardWaiting={open.length > 0}
        />
        <CardAnnouncer open={open} />
      </section>
      <SessionSide
        detail={detail}
        panel={panel}
        unviewed={unviewed}
        waiting={waiting}
        onSend={send}
        onFork={() => setForking(true)}
        onStation={(uuid) => {
          // Where the panel stands in for the conversation, step aside so the turn can be seen.
          if (window.matchMedia?.(NARROW_QUERY).matches) panel.setCollapsed(true);
          void jump(uuid);
        }}
        onVisual={links.showVisual}
      />
    </div>
  );
}

/** Route `/s/:id`: opens the session for as long as it is on screen. */
export function SessionView() {
  const { id = '' } = useParams();
  const status = useOpenSession((state) => state.status);
  const detail = useOpenSession((state) => state.detail);
  const loadError = useOpenSession((state) => state.loadError);
  const knownTitle = useSessions((state) => state.entries[id]?.title);

  // Anything that is not a session id never reaches the API or the socket: it names no session.
  const valid = SESSION_ID_RE.test(id);

  useEffect(() => {
    if (!valid) return;
    noteSessionOpened(id);
    void useOpenSession.getState().open(id);
    return () => useOpenSession.getState().close();
  }, [id, valid]);

  if (!valid || status === 'missing') return <SessionMissing />;
  if (status === 'error' || !detail || detail.entry.id !== id) {
    const error = status === 'error' ? (loadError ?? 'The request failed.') : null;
    return <SessionPending title={knownTitle} error={error} onRetry={() => void useOpenSession.getState().open(id)} />;
  }
  return <SessionLayout key={id} detail={detail} />;
}

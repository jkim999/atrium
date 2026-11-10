import type { SessionDetail } from '@shared/schema';
import { type CSSProperties, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CanvasPanel } from '../canvas';
import { canvasFor, sessionSlice, useUnviewedCount } from '../state/canvas';
import { useOpenSession } from '../state/open-session';
import { useSessions } from '../state/sessions';
import { BriefPanel } from './BriefPanel';
import { Cards } from './Cards';
import { Composer } from './Composer';
import { Conversation, type ConversationHandle } from './Conversation';
import { Header } from './Header';
import { Rail } from './Rail';
import { SessionMissing, SessionPending } from './SessionStates';
import { SidePanel } from './SidePanel';
import { CardAnnouncer, focusFirstCard, useFocusAfterSettle } from './card-focus';
import { useCanvasArrivals } from './canvas-arrivals';
import { useSessionKeys } from './keys';
import { type SessionLinks, SessionLinksContext } from './links';
import { lastErrorNotice, lastUserPrompt, openRequests } from './model';
import { type PanelState, usePanel } from './panel-prefs';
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

type SessionSideProps = {
  detail: SessionDetail;
  panel: PanelState;
  unviewed: number;
  canAnswerHere: boolean;
  onSend: (text: string) => Promise<void>;
  onFork: () => Promise<void>;
};

const logged = (what: string) => (error: unknown) => console.error(`[session] ${what} failed`, error);

/** Brief and Canvas. The canvas reports through `onSend`/`onFork` and owns its own errors beyond that. */
function SessionSide({ detail, panel, unviewed, canAnswerHere, onSend, onFork }: SessionSideProps) {
  const deltaSnapshot = useOpenSession((state) => state.deltaSnapshot);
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
          canAnswerHere={canAnswerHere}
          onSummary={() => void useOpenSession.getState().requestSummary()}
        />
      )}
      canvas={(
        <CanvasPanel
          sessionId={entry.id}
          entry={entry}
          visuals={detail.visuals}
          unreadableVisuals={detail.unreadableVisuals}
          onSend={(text) => void onSend(text).catch(logged('sending from the canvas'))}
          onFork={() => void onFork().catch(logged('forking from the canvas'))}
        />
      )}
    />
  );
}

function SessionLayout({ detail }: { detail: SessionDetail }) {
  const { entry, brief } = detail;
  const store = useOpenSession();
  const navigate = useNavigate();
  const panel = usePanel();
  const conversation = useRef<ConversationHandle>(null);
  const [renaming, setRenaming] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const { active, jump } = useStationJump(conversation);
  useStationFromLink(jump);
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
  useFocusAfterSettle(Object.keys(store.resolutions).length);

  const fork = async () => {
    const forked = await store.fork();
    navigate(`/s/${forked.id}`);
  };
  const send = async (text: string) => {
    await store.send(text);
    conversation.current?.jumpToLatest();
  };
  const loadOlder = () => {
    setOlderError(false);
    store.loadOlder().catch(() => setOlderError(true));
  };
  const open = openRequests(store.permissions, store.resolutions);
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
        {olderError && <p className="ses__inline-error" role="alert">Earlier turns could not be loaded. Try "Load earlier" again.</p>}
        <SessionLinksContext value={links}>
        <Conversation
          ref={conversation}
          items={store.items}
          brief={brief}
          hasMore={store.hasMore}
          loadingOlder={store.loadingOlder}
          onLoadOlder={loadOlder}
          settled={Object.keys(store.resolutions).length}
        >
          <Cards permissions={store.permissions} resolutions={store.resolutions} onDecide={store.decide} />
        </Conversation>
        </SessionLinksContext>
        <Composer
          entry={entry}
          failure={lastErrorNotice(store.items)}
          retryPrompt={lastUserPrompt(store.items)}
          onSend={send}
          onInterrupt={store.interrupt}
          onContinue={store.continueHere}
          onFork={fork}
          cardWaiting={open.length > 0}
        />
        <CardAnnouncer open={open} />
      </section>
      <SessionSide detail={detail} panel={panel} unviewed={unviewed} canAnswerHere={open.length > 0} onSend={send} onFork={fork} />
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

  useEffect(() => {
    void useOpenSession.getState().open(id);
    return () => useOpenSession.getState().close();
  }, [id]);

  if (status === 'missing') return <SessionMissing />;
  if (status === 'error' || !detail || detail.entry.id !== id) {
    const error = status === 'error' ? (loadError ?? 'The request failed.') : null;
    return <SessionPending title={knownTitle} error={error} onRetry={() => void useOpenSession.getState().open(id)} />;
  }
  return <SessionLayout key={id} detail={detail} />;
}

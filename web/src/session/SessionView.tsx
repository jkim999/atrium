import type { SessionDetail } from '@shared/schema';
import { SESSION_ID_RE } from '@shared/text';
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CanvasPanel } from '../canvas';
import { canvasFor, sessionSlice, useUnviewedCount } from '../state/canvas';
import { noteSessionOpened } from '../state/last-session';
import { useOpenSession } from '../state/open-session';
import { groupEntries, useSessions } from '../state/sessions';
import { type SessionAction, publishSessionActions } from '../ui/session-actions';
import type { MissedVisual } from '../state/missed-visuals';
import { BuildPanel } from '../build/BuildPanel';
import { TrackOffer } from '../build/TrackOffer';
import { trackAsBuild, useBuildsOn } from '../build/build-actions';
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
import { copyText, resumeCommand } from './format';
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

/**
 * The session that needs the owner next: the one after `current` among those that need them, in
 * the Network's order and whatever its project filter says, wrapping round. Null when no other does.
 */
export function nextNeeding(current: string): string | null {
  const { entries, filters } = useSessions.getState();
  const needing = groupEntries(entries, { ...filters, project: null })
    .flatMap((group) => group.entries)
    .filter((entry) => entry.attention === 'needs_you' || entry.id === current)
    .map((entry) => entry.id);
  const others = [...needing.slice(needing.indexOf(current) + 1), ...needing.slice(0, Math.max(0, needing.indexOf(current)))];
  return others.find((id) => id !== current) ?? null;
}

/** The message field, or what stands in for it while the session is not running here. */
function focusComposer(): void {
  document.querySelector<HTMLElement>('.ses-composer textarea, .ses-composer button:not(:disabled)')?.focus();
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
      build={entry.build ? <BuildPanel entry={entry} /> : undefined}
      openFindings={entry.build?.openFindings ?? 0}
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
  // A session with nothing drawn opens on the Brief, whichever tab was last chosen: an empty canvas says nothing about where the session stands.
  const panel = usePanel(detail.visuals.length === 0 && detail.unreadableVisuals.length === 0 ? 'brief' : null);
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
    onNextNeeding: () => {
      const next = nextNeeding(entry.id);
      if (next !== null) navigate(`/s/${next}`);
    },
    onStep: (direction) => conversation.current?.step(direction),
    onTab: panel.setTab,
    onBuild: () => {
      if (entry.build !== undefined) panel.setTab('build');
    },
    onTogglePanel: panel.toggleCollapsed,
    onRename: () => setRenaming(true),
    onAnswer: focusFirstCard,
    onReply: focusComposer,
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
  // A build is started from the menu, the palette or the Brief's offer; each ends on the Build tab.
  const buildsOn = useBuildsOn();
  const inBuild = entry.build !== undefined;
  const track = async () => {
    await trackAsBuild(entry.id);
    panel.setTab('build');
  };
  // The same actions as the header menu and the composer, offered to the command palette while this session is open.
  const { id, live, pinned, archived } = entry;
  useEffect(() => {
    const quietly = (what: string, run: () => Promise<unknown>) => () => void run().catch(logged(what));
    const actions: SessionAction[] = [
      ...(live === 'none' ? [{ key: 'continue', label: 'Continue this session here', run: quietly('continuing', store.continueHere) }] : []),
      // After the palette has closed and handed focus back, so the field that opens keeps it.
      { key: 'fork', label: 'Fork this session', run: () => void setTimeout(() => setForking(true)) },
      { key: 'rename', label: 'Rename this session', run: () => void setTimeout(() => setRenaming(true)) },
      { key: 'pin', label: pinned ? 'Unpin this session' : 'Pin this session', run: quietly('pinning', () => store.setFlags({ pinned: !pinned })) },
      { key: 'archive', label: archived ? 'Unarchive this session' : 'Archive this session', run: quietly('archiving', () => store.setFlags({ archived: !archived })) },
      { key: 'unseen', label: 'Mark this session unseen', run: quietly('marking unseen', store.markUnseen) },
      { key: 'resume', label: 'Copy the resume command', run: quietly('copying', () => copyText(resumeCommand(id))) },
      ...(inBuild ? [{ key: 'build-open', label: 'Show this session\'s build', run: () => panel.setTab('build') }] : []),
      ...(buildsOn && !inBuild ? [{ key: 'build-track', label: 'Track this session as a build', run: quietly('tracking as a build', track) }] : []),
    ];
    return publishSessionActions(actions);
    // `store` holds the actions and never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, live, pinned, archived, inBuild, buildsOn]);
  const open = openRequests(permissions, resolutions);
  // The last turn can still return results only while something is running it or it waits on the owner.
  const turnActive = entry.running !== undefined || open.length > 0 || (entry.live === 'external' && entry.attention === 'working');
  // A question the session was left waiting on has no card to answer; the reply goes as a message.
  const answerLeft = async (text: string) => {
    if (entry.live === 'none') await store.continueHere();
    await send(text);
  };
  const waiting = (
    <>
      {buildsOn && <TrackOffer entry={entry} brief={brief} onTracked={() => panel.setTab('build')} />}
      <BriefWaiting entry={entry} brief={brief} asked={asked} open={open} onDecide={store.decide} onGoToCard={focusFirstCard} onAnswer={answerLeft} />
    </>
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
        onTrack={buildsOn && !inBuild ? track : undefined}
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

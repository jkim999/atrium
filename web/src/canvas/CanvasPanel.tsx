import { Check, CircleAlert, GitFork, X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import type { SessionEntry, Visual } from '@shared/schema';
import { type CanvasActions, type CanvasNotice, type CanvasSession, SENT_TEXT, canvasFor, useCanvas } from '../state/canvas';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { TabPanel } from '../ui/Tabs';
import { EmptyCanvas } from './EmptyCanvas';
import { Unreadable } from './Unreadable';
import { VisualFrame } from './VisualFrame';
import { VisualMenu } from './VisualMenu';
import { VisualTabs } from './VisualTabs';
import './canvas.css';
import './canvas-motion.css';

export type CanvasPanelProps = {
  sessionId: string;
  entry: SessionEntry;
  visuals: Visual[];
  unreadableVisuals: { id: string; raw: string }[];
  onSend: (text: string) => void;
  onFork: () => void;
};

const SENT_LINE_MS = 4000;

/** Tells the store whether the panel is on screen (a hidden tab panel is not). */
function useOnScreen(ref: RefObject<HTMLElement | null>, canvas: CanvasActions): void {
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      canvas.setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last) canvas.setVisible(last.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, canvas]);
  // Gone from the page is not on screen: nothing that arrives later counts as looked at.
  useEffect(() => () => canvas.setVisible(false), [canvas]);
}

function NoticeLine({ notice, onClear }: { notice: CanvasNotice; onClear: (key: number) => void }) {
  useEffect(() => {
    if (notice.tone !== 'sent') return;
    const timer = window.setTimeout(() => onClear(notice.key), SENT_LINE_MS);
    return () => window.clearTimeout(timer);
  }, [notice, onClear]);
  const Icon = notice.tone === 'sent' ? Check : CircleAlert;
  return (
    <div className="canvas-notice" data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>
      <Icon size={14} aria-hidden="true" />
      <p className="canvas-notice__text">{notice.text}</p>
      {notice.tone !== 'sent' && (
        <IconButton label="Dismiss" size="sm" onClick={() => onClear(notice.key)}>
          <X size={14} aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}

function ReadOnlyLine({ onFork }: { onFork: () => void }) {
  return (
    <div className="canvas-readonly">
      <p>View only. This session isn't running in Atrium, so the canvas can't send anything to Claude.</p>
      <Button size="sm" variant="quiet" icon={<GitFork size={14} aria-hidden="true" />} onClick={onFork}>
        Continue as a fork
      </Button>
    </div>
  );
}

type SelectedProps = { state: CanvasSession; selectedId: string; readOnly: boolean; canvas: CanvasActions; notice: ReactNode };

/** Whatever the selected tab holds: a visual on the stage, or the stored data of one that could not be read. */
function Selected({ state, selectedId, readOnly, canvas, notice }: SelectedProps) {
  const visual = state.visuals[selectedId];
  const broken = state.unreadable.find((u) => u.id === selectedId);
  return (
    <>
      {!visual && notice}
      {visual && (
        <VisualFrame
          visual={visual} readOnly={readOnly} canvas={canvas} notice={notice}
          pending={state.pendingEdits[visual.id] ?? 0}
          dismissedRevision={state.dismissed[visual.id]}
          approvedRevision={state.approved[visual.id]}
        />
      )}
      {broken && <Unreadable reason="This visual's stored data couldn't be read, so it isn't drawn." raw={broken.raw} />}
    </>
  );
}

/**
 * The Canvas beside a conversation: the session's visuals as tabs, one on the
 * stage. Its state lives in the canvas store (hydrated here from the session
 * detail, kept current by the open session's events); owner actions go out
 * through the store.
 */
export function CanvasPanel({ sessionId, entry, visuals, unreadableVisuals, onSend, onFork }: CanvasPanelProps) {
  const canvas = useMemo(() => canvasFor(sessionId), [sessionId]);
  const state = useCanvas(sessionId);
  const rootRef = useRef<HTMLElement>(null);
  const tabsId = useId();
  const readOnly = entry.live !== 'atrium';

  useLayoutEffect(() => canvas.hydrate(visuals, unreadableVisuals), [canvas, visuals, unreadableVisuals]);
  useOnScreen(rootRef, canvas);

  const shown = state.order.flatMap((id) => state.visuals[id] ?? []);
  const selectedId = state.selectedId;
  const sendStarter = (text: string) => {
    onSend(text);
    canvas.notify('sent', SENT_TEXT);
  };
  const notice = state.notice && <NoticeLine notice={state.notice} onClear={canvas.clearNotice} />;

  return (
    <section ref={rootRef} className="canvas" aria-label="Canvas" data-readonly={readOnly || undefined}>
      {!selectedId ? (
        <>
          {notice}
          <EmptyCanvas readOnly={readOnly} onSend={sendStarter} onFork={onFork} />
        </>
      ) : (
        <>
          <div className="canvas-strip">
            <VisualTabs
              tabsId={tabsId} visuals={shown} unreadable={state.unreadable} unviewed={state.unviewed}
              selectedId={selectedId} onSelect={canvas.select}
            />
            {state.visuals[selectedId] && (
              <VisualMenu
                key={selectedId}
                title={state.visuals[selectedId].title}
                onDelete={() => canvas.deleteVisual(selectedId)}
              />
            )}
          </div>
          <TabPanel tabsId={tabsId} id={selectedId} active className="canvas__panel">
            {readOnly && <ReadOnlyLine onFork={onFork} />}
            <Selected state={state} selectedId={selectedId} readOnly={readOnly} canvas={canvas} notice={notice} />
          </TabPanel>
        </>
      )}
    </section>
  );
}

import type { SessionEntry } from '@shared/schema';
import { ArrowUp, CircleAlert, Copy, GitFork, Square } from 'lucide-react';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import './composer.css';
import { WorkingLine } from './WorkingLine';
import { copyText, resumeCommand } from './format';
import { modelName } from './working';

export type ComposerProps = {
  entry: SessionEntry;
  /** The last error notice, shown while the session's state is `failed`. */
  failure: string | null;
  /** The prompt "Try again" would re-send; null when there is none or it cannot be sent. */
  retryPrompt: string | null;
  onSend: (text: string) => Promise<void>;
  onInterrupt: () => Promise<void>;
  onContinue: () => Promise<void>;
  /** Start a fork with its first message (a fork exists only once it has a turn). */
  onFork: (text: string) => Promise<void>;
  /** True while the owner is writing the fork's first message. */
  forking: boolean;
  onForking: (open: boolean) => void;
};

/** Runs one named action at a time and keeps the reason when it fails. */
function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (key: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    work()
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(null));
  };
  return { busy, error, run };
}

function CopyResume({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void copyText(resumeCommand(id)).then(setCopied);
  return (
    <Button variant="quiet" size="sm" icon={<Copy size={12} aria-hidden="true" />} title={resumeCommand(id)} onClick={copy}>
      {copied ? 'Copied' : 'Copy resume command'}
    </Button>
  );
}

/** The first message of a fork: the fork is created when it is sent. */
function ForkField({ onFork, onCancel }: { onFork: ComposerProps['onFork']; onCancel: () => void }) {
  const [draft, setDraft] = useState('');
  const { busy, error, run } = useAction();
  const ref = useAutosize(draft);
  useEffect(() => ref.current?.focus(), [ref]);
  const start = () => {
    const text = draft.trim();
    if (text !== '') run('fork', () => onFork(text));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      start();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <div className="ses-composer">
      <div className="ses-composer__card">
        <textarea
          ref={ref}
          className="ses-composer__input"
          rows={1}
          aria-label="First message of the fork"
          placeholder="Message the fork"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="ses-composer__bar">
          <p className="ses-composer__note">Starts a copy with this message. The original stays as it is.</p>
          <Button variant="quiet" size="sm" disabled={busy !== null} onClick={onCancel}>Cancel</Button>
          <Button variant="primary" size="sm" loading={busy === 'fork'} disabled={draft.trim() === ''} onClick={start}>Start fork</Button>
        </div>
      </div>
      {error && <p className="ses-composer__error" role="alert">{error}</p>}
    </div>
  );
}

type NoteProps = Pick<ComposerProps, 'entry' | 'onContinue' | 'onForking'> & {
  /** The fork field was just closed: focus goes back to the button that opens it. */
  returnFocus: boolean;
};

/** Shown instead of the field when Atrium is not the one running the session. */
function ComposerNote({ entry, onContinue, onForking, returnFocus }: NoteProps) {
  const { busy, error, run } = useAction();
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (returnFocus) actions.current?.querySelector<HTMLElement>('[data-fork]')?.focus();
  }, [returnFocus]);
  const external = entry.live === 'external';
  const pid = entry.externalPid === undefined ? '' : ` (pid ${entry.externalPid})`;
  return (
    <div className="ses-composer">
      <div className="ses-composer__card ses-composer__card--note">
      <p className="ses-composer__note">
        {external
          ? `Running in a terminal${pid}. Atrium is observing.`
          : 'This session is not running. Continue it here, or branch off a copy.'}
      </p>
      <div className="ses-composer__actions" ref={actions}>
        {!external && (
          <Button variant="primary" size="sm" loading={busy === 'continue'} onClick={() => run('continue', onContinue)}>
            Continue here
          </Button>
        )}
        <Button data-fork="" variant="quiet" size="sm" icon={<GitFork size={12} aria-hidden="true" />} disabled={busy === 'continue'} onClick={() => onForking(true)}>
          Continue as a fork
        </Button>
        <CopyResume id={entry.id} />
      </div>
      </div>
      {error && <p className="ses-composer__error" role="alert">{error}</p>}
    </div>
  );
}

type FailureProps = { text: string; retryPrompt: string | null; onSend: ComposerProps['onSend'] };

function Failure({ text, retryPrompt, onSend }: FailureProps) {
  const { busy, error, run } = useAction();
  return (
    <div className="ses-composer__failure" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <p className="ses-composer__failure-text">{error ?? text}</p>
      {retryPrompt !== null && (
        <Button size="sm" loading={busy === 'retry'} onClick={() => run('retry', () => onSend(retryPrompt))}>Try again</Button>
      )}
    </div>
  );
}

const MAX_LINES = 8;

/** Grows the textarea with its content up to eight lines, then lets it scroll. */
function useAutosize(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const style = getComputedStyle(el);
    const line = Number.parseFloat(style.lineHeight) || 21;
    const frame = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom) || 0;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, line * MAX_LINES + frame)}px`;
  }, [value]);
  return ref;
}

/** What will answer the message: the model and effort of Claude's last reply. */
function Answering({ entry }: Pick<ComposerProps, 'entry'>) {
  return (
    <p className="ses-composer__model truncate">
      {entry.model !== undefined && <span title={entry.model}>{modelName(entry.model)}</span>}
      {entry.effort !== undefined && <span className="ses-composer__effort">{entry.effort}</span>}
    </p>
  );
}

function ComposerField({ entry, onSend, onInterrupt }: Pick<ComposerProps, 'entry' | 'onSend' | 'onInterrupt'>) {
  const [draft, setDraft] = useState('');
  const { busy, error, run } = useAction();
  const ref = useAutosize(draft);
  const working = entry.running !== undefined;
  const shared = entry.alsoOpenPid !== undefined;
  const empty = draft.trim() === '';

  const send = () => {
    const text = draft.trim();
    if (text === '' || shared) return;
    const sent = draft;
    run('send', async () => {
      await onSend(text);
      // Whatever was typed while the message was on its way stays in the field.
      setDraft((current) => (current.startsWith(sent) ? current.slice(sent.length).trimStart() : current));
    });
  };
  const stop = () => run('stop', onInterrupt);
  /** Both buttons leave once they have done their work; the field keeps the keyboard. */
  const press = (act: () => void) => () => {
    ref.current?.focus();
    act();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    } else if (event.key === 'Escape' && working) {
      event.preventDefault();
      stop();
    }
  };

  return (
    <div className="ses-composer" data-working={working || undefined}>
      <div className="ses-composer__card">
        <textarea
          ref={ref}
          className="ses-composer__input"
          rows={1}
          aria-label="Message Claude"
          placeholder={working ? 'Queue a message for when this turn ends' : 'Message Claude'}
          value={draft}
          disabled={shared}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="ses-composer__bar">
          {shared ? (
            <p className="ses-composer__note">
              {`Also open in terminal (pid ${entry.alsoOpenPid}). Two writers would corrupt the session: close it there to type here.`}
            </p>
          ) : (
            <Answering entry={entry} />
          )}
          {working && (
            <IconButton variant="solid" label="Stop" hint="Esc" loading={busy === 'stop'} onClick={press(stop)}>
              <Square size={10} fill="currentColor" aria-hidden="true" />
            </IconButton>
          )}
          {/* One button at rest: while a turn runs, Send joins Stop only once there is something to queue. */}
          {(!working || !empty || busy === 'send') && (
            <IconButton variant="primary" label="Send" hint="Enter" loading={busy === 'send'} disabled={shared || empty} onClick={press(send)}>
              <ArrowUp size={16} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </div>
      {error && <p className="ses-composer__error" role="alert">{error}</p>}
    </div>
  );
}

/** The bottom of the conversation: the last failure (if any), then the field or the note that replaces it. */
export function Composer(props: ComposerProps) {
  const { entry, failure, retryPrompt, onSend, onInterrupt, onContinue, onFork, forking, onForking } = props;
  const canType = entry.live === 'atrium';
  const [closedFork, setClosedFork] = useState(false);
  const closeFork = () => {
    setClosedFork(true);
    onForking(false);
  };
  const dock = useRef<HTMLDivElement>(null);
  // One hand-back per close: the note's own effect has run by now, so a later remount takes no focus.
  // In a running session the fork field was opened from the palette, and the message field takes focus back.
  useEffect(() => {
    if (!closedFork) return;
    if (canType) dock.current?.querySelector<HTMLElement>('.ses-composer__input')?.focus();
    setClosedFork(false);
  }, [closedFork, canType]);
  const note = <ComposerNote entry={entry} onContinue={onContinue} onForking={onForking} returnFocus={closedFork} />;
  const field = <ComposerField entry={entry} onSend={onSend} onInterrupt={onInterrupt} />;
  return (
    <div className="ses-composer-dock" ref={dock}>
      <WorkingLine entry={entry} />
      {entry.attention === 'failed' && failure !== null && (
        <Failure text={failure} retryPrompt={canType && entry.alsoOpenPid === undefined ? retryPrompt : null} onSend={onSend} />
      )}
      {forking ? <ForkField onFork={onFork} onCancel={closeFork} /> : canType ? field : note}
    </div>
  );
}

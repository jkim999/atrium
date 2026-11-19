import type { SessionEntry } from '@shared/schema';
import { CircleAlert, Copy, GitFork } from 'lucide-react';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { Button } from '../ui/Button';
import { Kbd } from '../ui/Kbd';
import './composer.css';
import { copyText, resumeCommand } from './format';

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
  /** A permission, question or plan card is waiting above; the hint names the key that reaches it. */
  cardWaiting?: boolean;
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
    <Button variant="quiet" icon={<Copy size={14} aria-hidden="true" />} title={resumeCommand(id)} onClick={copy}>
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
      <p className="ses-composer__note">A fork copies this conversation and leaves the original as it is. It starts with your next message.</p>
      <div className="ses-composer__field">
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
        <Button disabled={busy !== null} onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={busy === 'fork'} disabled={draft.trim() === ''} onClick={start}>Start fork</Button>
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
    <div className="ses-composer ses-composer--note">
      <p className="ses-composer__note">
        {external
          ? `Running in a terminal${pid}. Atrium is observing.`
          : 'This session is not running. Continue it here, or branch off a copy.'}
      </p>
      <div className="ses-composer__actions" ref={actions}>
        {!external && (
          <Button variant="primary" loading={busy === 'continue'} onClick={() => run('continue', onContinue)}>
            Continue here
          </Button>
        )}
        <Button data-fork="" icon={<GitFork size={14} aria-hidden="true" />} disabled={busy === 'continue'} onClick={() => onForking(true)}>
          Continue as a fork
        </Button>
        <CopyResume id={entry.id} />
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

function ComposerField({ entry, onSend, onInterrupt, cardWaiting }: Pick<ComposerProps, 'entry' | 'onSend' | 'onInterrupt' | 'cardWaiting'>) {
  const [draft, setDraft] = useState('');
  const { busy, error, run } = useAction();
  const ref = useAutosize(draft);
  const working = entry.running !== undefined;
  const shared = entry.alsoOpenPid !== undefined;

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
      {shared && <p className="ses-composer__note">{`Also open in terminal (pid ${entry.alsoOpenPid})`}</p>}
      <div className="ses-composer__field">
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
        {working && <Button loading={busy === 'stop'} onClick={stop}>Stop</Button>}
        <Button variant="primary" loading={busy === 'send'} disabled={shared || draft.trim() === ''} onClick={send}>Send</Button>
      </div>
      {error && <p className="ses-composer__error" role="alert">{error}</p>}
      <p className="ses-composer__hint">
        {shared ? (
          'Two writers would corrupt the session. Close it in the terminal to type here.'
        ) : (
          <>
            <Kbd>Enter</Kbd> send <Kbd>Shift</Kbd> <Kbd>Enter</Kbd> new line
            {working && <> <Kbd>Esc</Kbd> stop</>}
            {cardWaiting && <> <Kbd>⌥</Kbd> <Kbd>A</Kbd> answer the card above</>}
          </>
        )}
      </p>
    </div>
  );
}

/** The bottom of the conversation: the last failure (if any), then the field or the note that replaces it. */
export function Composer(props: ComposerProps) {
  const { entry, failure, retryPrompt, onSend, onInterrupt, onContinue, onFork, forking, onForking, cardWaiting } = props;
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
  const field = <ComposerField entry={entry} onSend={onSend} onInterrupt={onInterrupt} cardWaiting={cardWaiting} />;
  return (
    <div className="ses-composer-dock" ref={dock}>
      {entry.attention === 'failed' && failure !== null && (
        <Failure text={failure} retryPrompt={canType && entry.alsoOpenPid === undefined ? retryPrompt : null} onSend={onSend} />
      )}
      {forking ? <ForkField onFork={onFork} onCancel={closeFork} /> : canType ? field : note}
    </div>
  );
}

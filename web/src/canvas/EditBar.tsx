import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { DUR, EASE_OUT, play } from '../ui/motion';

export type EditBarProps = {
  /** How many edits Claude has not been sent. */
  count: number;
  /** The edits in words, from `diffSpec`. */
  sentences: string[];
  onSend: () => Promise<unknown>;
  onDiscard: () => Promise<unknown>;
};

/** Shown while the owner has edits Claude has not been sent. */
export function EditBar({ count, sentences, onSend, onDiscard }: EditBarProps) {
  const [busy, setBusy] = useState<'send' | 'discard' | null>(null);
  const run = (which: 'send' | 'discard', action: () => Promise<unknown>) => async () => {
    setBusy(which);
    try {
      await action();
    } finally {
      setBusy(null);
    }
  };
  const summary = sentences.join('; ');
  // Rises 8px into place when the first unsent edit is made. Played on mount only, so showing the Canvas tab again does not replay it.
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    play(ref.current, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], {
      duration: DUR.fast, easing: EASE_OUT,
    });
  }, []);
  return (
    <div ref={ref} className="edit-bar" role="group" aria-label="Unsent changes">
      <p className="edit-bar__text">
        <strong className="edit-bar__count">{count === 1 ? '1 change not sent' : `${count} changes not sent`}</strong>
        <span className="edit-bar__what truncate" title={summary}>{summary}</span>
      </p>
      <Button size="sm" variant="quiet" loading={busy === 'discard'} disabled={busy === 'send'} onClick={run('discard', onDiscard)}>
        Discard
      </Button>
      <Button size="sm" variant="primary" loading={busy === 'send'} disabled={busy === 'discard'} onClick={run('send', onSend)}>
        Send to Claude
      </Button>
    </div>
  );
}

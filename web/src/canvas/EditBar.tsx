import { useState } from 'react';
import { Button } from '../ui/Button';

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
  return (
    <div className="edit-bar" role="group" aria-label="Unsent changes">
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

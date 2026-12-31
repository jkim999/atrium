import type { SessionEntry, StandingSource } from '@shared/schema';
import { Pencil } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import { PhaseMark } from '../build/PhaseTrack';
import { IconButton } from '../ui/IconButton';
import { StateMark, attentionLabel } from '../ui/StateMark';
import { withCode } from '../ui/with-code';
import { ago, plural } from './format';
import { withoutRawCanvas } from './items/canvas-message';

export type TitleBlockProps = {
  entry: SessionEntry;
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
  /** Called with the new title; the caller reports failure through `error`. */
  onRename: (title: string) => void;
  /** Why the last rename or menu action failed. */
  error: string | null;
  now: number;
};

const SOURCE_TAG: Partial<Record<StandingSource, string>> = { recap: 'recap', summary: 'summary', inferred: 'inferred' };

function TitleField({ title, onCommit, onCancel }: { title: string; onCommit: (title: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const next = event.currentTarget.value.trim();
      if (next === '' || next === title) onCancel();
      else onCommit(next);
    }
  };
  return (
    <input
      ref={ref}
      className="ses-field ses-title-block__field"
      type="text"
      aria-label="Session title"
      defaultValue={title}
      maxLength={200}
      onKeyDown={onKeyDown}
      onBlur={onCancel}
    />
  );
}

function metaParts(entry: SessionEntry): string[] {
  return [
    entry.project,
    entry.branch ?? '',
    entry.model ?? '',
    plural(entry.stationCount, 'turn'),
    entry.live === 'external' ? `in terminal${entry.externalPid === undefined ? '' : ` (pid ${entry.externalPid})`}` : '',
    entry.origin === 'programmatic' ? 'batch run' : '',
  ].filter(Boolean);
}

/** The sentence without a leading "<state> — ": the state word is already set beside it. */
function afterState(standing: string, state: string): string {
  const lead = `${state} — `;
  return standing.startsWith(lead) ? standing.slice(lead.length) : standing;
}

/** The session's title block, as on a drawing: title, where it lives, how far along, and its state in a sentence. */
export function TitleBlock({ entry, renaming, onRenaming, onRename, error, now }: TitleBlockProps) {
  const tag = SOURCE_TAG[entry.standingSource];
  const standing = afterState(withoutRawCanvas(entry.standing), attentionLabel(entry.attention));
  const age = tag === 'recap' && entry.standingAt !== undefined ? ` · ${ago(entry.standingAt, now)}` : '';
  return (
    <div className="ses-title-block">
      <div className="ses-title-block__title">
        {renaming ? (
          <TitleField
            title={entry.title}
            onCancel={() => onRenaming(false)}
            onCommit={(title) => {
              onRenaming(false);
              onRename(title);
            }}
          />
        ) : (
          <>
            {/* The pencil is the keyboard path; clicking the title is the pointer shortcut. */}
            <h1 className="ses-title-block__name truncate" title={entry.title} onClick={() => onRenaming(true)}>{entry.title}</h1>
            <IconButton className="ses-title-block__edit" label="Rename session" size="sm" onClick={() => onRenaming(true)}>
              <Pencil size={12} aria-hidden="true" />
            </IconButton>
          </>
        )}
      </div>
      {error && <p className="ses-title-block__error" role="alert">{error}</p>}
      <p className="ses-title-block__meta">
        <span className="truncate">{metaParts(entry).join(' · ')}</span>
        {entry.build && <PhaseMark build={entry.build} />}
      </p>
      <p className="ses-title-block__standing" title={standing}>
        <StateMark attention={entry.attention} size="sm" decorative />
        <span className="ses-title-block__state" data-attention={entry.attention}>{attentionLabel(entry.attention)}</span>
        {tag && <span className="ses-title-block__tag">{`${tag}${age}`}</span>}
        <span className="truncate">{withCode(standing)}</span>
      </p>
    </div>
  );
}

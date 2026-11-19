import type { BuildView, PatchBuildBody } from '@shared/schema';
import { Copy, Pencil } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { copyText } from '../session/format';
import { patchBuild } from '../state/builds';
import { IconButton } from '../ui/IconButton';

type RowProps = {
  label: string;
  /** What is shown; null when there is none. */
  value: string | null;
  /** What is copied and edited, when it differs from what is shown. */
  full?: string | null;
  missing: string;
  onSave: (value: string) => Promise<unknown>;
};

function Field({ label, initial, onCommit, onCancel }: { label: string; initial: string; onCommit: (v: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const next = event.currentTarget.value.trim();
      if (next === initial) onCancel();
      else onCommit(next);
    }
  };
  return <input ref={ref} className="ses-field build-art__field" type="text" aria-label={label} defaultValue={initial} maxLength={1024} onKeyDown={onKeyDown} onBlur={onCancel} />;
}

function Row({ label, value, full, missing, onSave }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const whole = full ?? value;
  const commit = (next: string) => {
    setEditing(false);
    setError(null);
    onSave(next).catch((cause: unknown) => setError(errorMessage(cause)));
  };
  return (
    <div className="build-art__row">
      <dt className="build-art__label">{label}</dt>
      <dd className="build-art__value">
        {editing ? (
          <Field label={label} initial={whole ?? ''} onCommit={commit} onCancel={() => setEditing(false)} />
        ) : (
          <>
            {value === null ? <span className="build-art__missing">{missing}</span> : <code className="build-art__code truncate" title={whole ?? undefined}>{value}</code>}
            {whole !== null && (
              <IconButton label={copied ? `${label} copied` : `Copy the ${label.toLowerCase()}`} size="sm" onClick={() => void copyText(whole).then(setCopied)}>
                <Copy size={12} aria-hidden="true" />
              </IconButton>
            )}
            <IconButton label={value === null ? `Set the ${label.toLowerCase()}` : `Change the ${label.toLowerCase()}`} size="sm" onClick={() => setEditing(true)}>
              <Pencil size={12} aria-hidden="true" />
            </IconButton>
          </>
        )}
      </dd>
      {error && <p className="build__error build-art__error" role="alert">{error}</p>}
    </div>
  );
}

const WRITERS = [['claude', 'Claude'], ['codex', 'Codex'], ['other', 'Someone else']] as const;

/** What the build is made of: its spec, its plan, where the work started, and who wrote the code. */
export function Artifacts({ build }: { build: BuildView }) {
  const save = (patch: PatchBuildBody) => patchBuild(build.id, patch);
  const path = (key: 'specPath' | 'planPath') => (value: string) => save({ [key]: value === '' ? null : value });
  return (
    <dl className="build-art">
      <Row label="Spec" value={build.specPath} missing="No spec found" onSave={path('specPath')} />
      <Row label="Plan" value={build.planPath} missing="No plan found" onSave={path('planPath')} />
      <Row
        label="Base commit" value={build.baseRef?.slice(0, 7) ?? null} full={build.baseRef} missing="Not in a git repository"
        onSave={(value) => (value === '' ? Promise.reject(new Error('A build needs a commit to compare against.')) : save({ baseRef: value }))}
      />
      <div className="build-art__row">
        <dt className="build-art__label"><label htmlFor={`writer-${build.id}`}>Written by</label></dt>
        <dd className="build-art__value">
          <select
            id={`writer-${build.id}`}
            className="ses-field build-art__select"
            value={build.implementer}
            onChange={(event) => void save({ implementer: event.target.value as BuildView['implementer'] }).catch(() => undefined)}
          >
            {WRITERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </dd>
      </div>
    </dl>
  );
}

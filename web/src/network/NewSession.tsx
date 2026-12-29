import { DEFAULT_PERMISSION_MODE, type PermissionMode, SessionEntrySchema } from '@shared/schema';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api, errorMessage } from '../api/client';
import { useSessions } from '../state/sessions';
import { noteStartedHere } from '../state/started-here';
import { Button } from '../ui/Button';
import { Kbd } from '../ui/Kbd';
import { keyboardInitiated } from '../ui/motion';
import { DirField } from './DirField';
import './new-session.css';

const MODES: ReadonlyArray<{ value: PermissionMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'default', label: 'Manual' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan' },
];

/**
 * Claude Code's own model aliases, so the list does not go stale with each release.
 * The empty value sends no model: the session uses whatever Claude Code is set to.
 */
const MODELS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Claude Code default' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

type Errors = { cwd?: string; prompt?: string; form?: string };

export type NewSessionProps = { onClose: () => void };

function useRecentDirs(): string[] {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    api.get<unknown>('/dirs/recent').then(
      (data) => {
        if (current && Array.isArray(data)) setRecent(data.filter((dir): dir is string => typeof dir === 'string'));
      },
      // Suggestions are a convenience; any path can still be typed.
      (error: unknown) => console.warn('[network] recent directories could not be loaded', error),
    );
    return () => {
      current = false;
    };
  }, []);
  return recent;
}

function validate(cwd: string, prompt: string): Errors {
  if (cwd === '') return { cwd: 'Choose the directory to work in.' };
  if (prompt === '') return { prompt: 'Write the first message for the session.' };
  return {};
}

/** Start a session: an inline panel under the top bar. Escape closes it; a successful start opens the session. */
export function NewSession({ onClose }: NewSessionProps) {
  const ids = useId();
  const navigate = useNavigate();
  const recent = useRecentDirs();
  const dirRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [cwd, setCwd] = useState('');
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<PermissionMode>(DEFAULT_PERMISSION_MODE);
  const [model, setModel] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [starting, setStarting] = useState(false);

  useEffect(() => dirRef.current?.focus(), []);

  // Opened with the pointer it drops in from the top bar; opened with `n` it is simply there.
  const [entered] = useState(() => !keyboardInitiated());

  const fail = (next: Errors) => {
    setErrors(next);
    if (next.cwd) dirRef.current?.focus();
    else if (next.prompt) promptRef.current?.focus();
  };

  const start = async () => {
    const invalid = validate(cwd.trim(), prompt.trim());
    if (invalid.cwd || invalid.prompt) return fail(invalid);
    setErrors({});
    setStarting(true);
    try {
      const data = await api.post<unknown>('/sessions', { cwd: cwd.trim(), prompt: prompt.trim(), permissionMode: mode, ...(model !== '' && { model }) });
      const entry = SessionEntrySchema.parse(data);
      useSessions.getState().apply({ type: 'sessions.changed', entries: [entry], removed: [] });
      noteStartedHere(entry.id);
      onClose();
      navigate(`/s/${entry.id}`);
    } catch (error) {
      if (!(error instanceof ApiError)) console.error('[network] starting a session failed', error);
      const badCwd = error instanceof ApiError && error.code === 'bad_cwd';
      fail(badCwd ? { cwd: error.message } : { form: `The session did not start. ${errorMessage(error)}` });
    } finally {
      setStarting(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!starting) void start();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      onSubmit(event);
    }
  };

  return (
    <section className="new-session" aria-label="New session" data-enter={entered ? '' : undefined}>
      <form className="new-session__form" noValidate onSubmit={onSubmit} onKeyDown={onKeyDown}>
        <div className="new-session__field new-session__field--dir">
          <span className="new-session__label" aria-hidden="true">Directory</span>
          <DirField
            value={cwd}
            onChange={(value) => {
              setCwd(value);
              // The message was about the old path; it goes as soon as the path changes.
              setErrors((current) => (current.cwd ? { ...current, cwd: undefined } : current));
            }}
            recent={recent}
            inputRef={dirRef}
            errorId={errors.cwd ? `${ids}-cwd` : undefined}
          />
          {errors.cwd && <p id={`${ids}-cwd`} className="new-session__error">{errors.cwd}</p>}
        </div>
        <label className="new-session__field new-session__field--model">
          <span className="new-session__label">Model</span>
          <select className="net-field net-field--select" value={model} onChange={(event) => setModel(event.target.value)}>
            {MODELS.map(({ value, label }) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="new-session__field new-session__field--mode">
          <span className="new-session__label">Permission mode</span>
          <select className="net-field net-field--select" value={mode} onChange={(event) => setMode(event.target.value as PermissionMode)}>
            {MODES.map(({ value, label }) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="new-session__field new-session__field--prompt">
          <span className="new-session__label">First message</span>
          <textarea
            ref={promptRef}
            className="net-field net-field--area"
            rows={3}
            placeholder="What should this session do?"
            value={prompt}
            aria-invalid={errors.prompt ? true : undefined}
            aria-describedby={errors.prompt ? `${ids}-prompt` : undefined}
            onChange={(event) => {
              setPrompt(event.target.value);
              setErrors((current) => (current.prompt ? { ...current, prompt: undefined } : current));
            }}
          />
          {errors.prompt && <p id={`${ids}-prompt`} className="new-session__error">{errors.prompt}</p>}
        </label>
        <div className="new-session__actions">
          <Button type="submit" variant="primary" loading={starting}>Start</Button>
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <span className="new-session__hint"><Kbd>⌘↵</Kbd> start <Kbd>Esc</Kbd> close</span>
          {errors.form && <p className="new-session__error" role="alert">{errors.form}</p>}
        </div>
      </form>
    </section>
  );
}

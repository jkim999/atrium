import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '../ui/Button';
import { type CardProps, CardShell, useDecision } from './CardShell';
import { prettyJson } from './format';

/** Claude wants to use a tool. Allow once, always (when offered), or deny with a word of why. */
export function PermissionCard({ request, onDecide }: CardProps) {
  const { busy, error, run } = useDecision(onDecide);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const inputId = useId();
  const deny = () => run('deny', note.trim() ? { decision: 'deny', note: note.trim() } : { decision: 'deny' });
  return (
    <CardShell title={request.title ?? request.toolName} kind="tool" error={error}>
      {request.description && <p className="ses-card__text">{request.description}</p>}
      <p className="ses-card__summary">
        {request.title && <span className="ses-card__tool">{request.toolName}</span>}
        <code>{request.inputSummary}</code>
      </p>
      <button type="button" className="ses-disclosure" aria-expanded={open} aria-controls={inputId} onClick={() => setOpen(!open)}>
        <ChevronRight className="ses-disclosure__chevron" size={12} aria-hidden="true" />
        Full input
      </button>
      {open && <pre id={inputId} className="ses-card__pre" tabIndex={0}>{prettyJson(request.input)}</pre>}
      <div className="ses-card__actions">
        <Button variant="primary" loading={busy === 'allow'} disabled={busy !== null && busy !== 'allow'} onClick={() => run('allow', { decision: 'allow' })}>
          Allow once
        </Button>
        {request.allowAlways && (
          <Button loading={busy === 'always'} disabled={busy !== null && busy !== 'always'} onClick={() => run('always', { decision: 'always' })}>
            Always allow
          </Button>
        )}
        <span className="ses-card__deny">
          <input
            className="ses-field"
            type="text"
            aria-label="Note for Claude if you deny"
            placeholder="Say what to do instead (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && note.trim() !== '' && deny()}
          />
          <Button loading={busy === 'deny'} disabled={busy !== null && busy !== 'deny'} onClick={deny}>Deny</Button>
        </span>
      </div>
    </CardShell>
  );
}

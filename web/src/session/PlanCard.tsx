import { useState } from 'react';
import { Button } from '../ui/Button';
import { Markdown } from '../ui/Markdown';
import { type CardProps, CardShell, useDecision } from './CardShell';
import { prettyJson } from './format';

function planText(input: unknown): string {
  if (typeof input === 'object' && input !== null && 'plan' in input && typeof input.plan === 'string') return input.plan;
  return `\`\`\`json\n${prettyJson(input)}\n\`\`\``;
}

/** Claude proposes a plan and waits. Approve it, or send it back with what should change. */
export function PlanCard({ request, onDecide }: CardProps) {
  const { busy, error, run } = useDecision(onDecide);
  const [note, setNote] = useState('');
  const keep = () => run('deny', note.trim() ? { decision: 'deny', note: note.trim() } : { decision: 'deny' });
  return (
    <CardShell title={request.title ?? 'Claude proposes a plan'} kind="plan" error={error}>
      <div className="ses-card__plan" tabIndex={0}>
        <Markdown text={planText(request.input)} />
      </div>
      <div className="ses-card__actions">
        <Button variant="primary" loading={busy === 'allow'} disabled={busy !== null && busy !== 'allow'} onClick={() => run('allow', { decision: 'allow' })}>
          Approve
        </Button>
        <span className="ses-card__deny">
          <input
            className="ses-field"
            type="text"
            aria-label="What should change"
            placeholder="What should change (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && note.trim() !== '' && keep()}
          />
          <Button loading={busy === 'deny'} disabled={busy !== null && busy !== 'deny'} onClick={keep}>Keep planning</Button>
        </span>
      </div>
    </CardShell>
  );
}

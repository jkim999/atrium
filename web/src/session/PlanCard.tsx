import { Button } from '../ui/Button';
import { Markdown } from '../ui/Markdown';
import { type CardProps, CardShell, useDecision } from './CardShell';
import { DenyWithNote } from './DenyWithNote';
import { prettyJson } from './format';

function planText(input: unknown): string {
  if (typeof input === 'object' && input !== null && 'plan' in input && typeof input.plan === 'string') return input.plan;
  return `\`\`\`json\n${prettyJson(input)}\n\`\`\``;
}

/** Claude proposes a plan and waits. Approve it, or send it back with what should change. */
export function PlanCard({ request, onDecide }: CardProps) {
  const { busy, error, run } = useDecision(onDecide);
  return (
    <CardShell title={request.title ?? 'Claude proposes a plan'} kind="plan" error={error}>
      <div className="ses-card__plan" tabIndex={0}>
        <Markdown text={planText(request.input)} />
      </div>
      <div className="ses-card__actions">
        <Button variant="primary" size="sm" loading={busy === 'allow'} disabled={busy !== null && busy !== 'allow'} onClick={() => run('allow', { decision: 'allow' })}>
          Approve
        </Button>
        <DenyWithNote
          label="Keep planning"
          addLabel="Say what should change"
          fieldLabel="What should change"
          loading={busy === 'deny'}
          disabled={busy !== null && busy !== 'deny'}
          onDeny={(note) => run('deny', { decision: 'deny', ...(note !== undefined && { note }) })}
        />
      </div>
    </CardShell>
  );
}

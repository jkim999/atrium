import type { PermissionDecision, PermissionRequest } from '@shared/schema';
import { ResolvedRecord } from './CardShell';
import { PermissionCard } from './PermissionCard';
import { PlanCard } from './PlanCard';
import { QuestionCard } from './QuestionCard';
import type { Resolution } from './model';

export type CardsProps = {
  permissions: PermissionRequest[];
  resolutions: Record<string, Resolution>;
  onDecide: (requestId: string, decision: PermissionDecision) => Promise<void>;
};

const CARD = { tool: PermissionCard, question: QuestionCard, plan: PlanCard } as const;

/** Requests of this visit in arrival order: open ones as cards, settled ones as one-line records. */
export function Cards({ permissions, resolutions, onDecide }: CardsProps) {
  if (permissions.length === 0) return null;
  return (
    <div className="ses-cards">
      {permissions.map((request) => {
        const outcome = resolutions[request.id];
        if (outcome) return <ResolvedRecord key={request.id} request={request} outcome={outcome} />;
        const Card = CARD[request.kind];
        return <Card key={request.id} request={request} onDecide={(decision) => onDecide(request.id, decision)} />;
      })}
    </div>
  );
}

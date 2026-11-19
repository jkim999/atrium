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
  /** What the owner answered to each question request, by request id. */
  answers?: Record<string, Record<string, string>>;
  /** Questions (by their first question's text) whose answer the turn above already records. */
  recorded?: ReadonlySet<string>;
  /** When the current turn began. A request settled in an earlier turn is in the conversation above; its record goes. */
  turnStartedAt?: number;
};

const CARD = { tool: PermissionCard, question: QuestionCard, plan: PlanCard } as const;

/** Requests of this visit in arrival order: open ones as cards, settled ones as one-line records. */
export function Cards({ permissions, resolutions, onDecide, answers, recorded, turnStartedAt = 0 }: CardsProps) {
  // An answered question is recorded in its turn, with the answer; a second line here would only repeat it.
  const inTurn = (request: PermissionRequest): boolean =>
    (resolutions[request.id] !== undefined && request.at < turnStartedAt)
    || (request.kind === 'question' && resolutions[request.id] === 'allowed' && recorded?.has(request.questions?.[0]?.question ?? '') === true);
  if (permissions.every(inTurn)) return null;
  return (
    <div className="ses-cards">
      {permissions.map((request) => {
        const outcome = resolutions[request.id];
        if (inTurn(request)) return null;
        if (outcome) return <ResolvedRecord key={request.id} request={request} outcome={outcome} answers={answers?.[request.id]} />;
        const Card = CARD[request.kind];
        return <Card key={request.id} request={request} onDecide={(decision) => onDecide(request.id, decision)} />;
      })}
    </div>
  );
}

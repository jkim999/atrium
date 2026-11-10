/**
 * Parks the SDK's permission callbacks as `PermissionRequest`s until the owner answers
 * in the browser (spec §6.5, §14). Every ask settles exactly once, as an allow or a deny:
 * by `resolve`, by its abort signal (-> cancelled), or by `cancelAll`.
 *
 * Events: 'requested' (PermissionRequest), 'resolved' ({ sessionId, requestId, outcome }).
 */
import { EventEmitter } from 'node:events';
import { z } from 'zod';
import type { Brief, PermissionDecision, PermissionRequest } from '../../shared/schema';
import { truncateWords } from '../../shared/text';
import { toolSummary } from '../brief/timeline';
import type { DriverPermissionAsk, DriverPermissionReply } from './driver';

export type ResolvedOutcome = 'allowed' | 'denied' | 'cancelled';
export type ResolvedEvent = { sessionId: string; requestId: string; outcome: ResolvedOutcome };

export const PENDING_MAX = 140;
export const DENIED_MESSAGE = 'The owner denied this request.';
export const CANCELLED_MESSAGE = 'The request was cancelled.';

const QuestionsSchema = z.array(z.object({
  question: z.string(),
  header: z.string().optional(),
  multiSelect: z.boolean().default(false),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
}));

type Parked = { request: PermissionRequest; settle: (reply: DriverPermissionReply, outcome: ResolvedOutcome) => void };

function kindOf(toolName: string): PermissionRequest['kind'] {
  if (toolName === 'AskUserQuestion') return 'question';
  return toolName === 'ExitPlanMode' ? 'plan' : 'tool';
}

function buildRequest(sessionId: string, a: DriverPermissionAsk): PermissionRequest {
  const kind = kindOf(a.toolName);
  const questions = kind === 'question' ? QuestionsSchema.safeParse(a.input.questions) : null;
  return {
    id: a.id,
    sessionId,
    at: Date.now(),
    toolName: a.toolName,
    kind,
    ...(a.title !== undefined && { title: a.title }),
    ...(a.description !== undefined && { description: a.description }),
    inputSummary: toolSummary(a.toolName, a.input),
    input: a.input,
    allowAlways: a.allowAlways,
    ...(questions?.success === true && { questions: questions.data }),
  };
}

/** The reply a decision gives for a request. */
export function replyFor(request: PermissionRequest, d: PermissionDecision): DriverPermissionReply {
  if (d.decision === 'deny') {
    const note = d.note?.trim();
    return { behavior: 'deny', message: note ? `The owner denied this: ${note}` : DENIED_MESSAGE };
  }
  if (request.kind === 'question') {
    const input = (request.input ?? {}) as Record<string, unknown>;
    return { behavior: 'allow', always: false, updatedInput: { ...input, answers: d.answers ?? {} } };
  }
  return { behavior: 'allow', always: d.decision === 'always' && request.allowAlways };
}

/** The brief's `pending` for a session's open requests (first one wins). */
export function pendingOf(requests: PermissionRequest[]): Brief['pending'] {
  const first = requests[0];
  if (first === undefined) return null;
  if (first.kind === 'question') {
    const text = first.questions?.[0]?.question ?? 'Has a question';
    return { kind: 'question', text: truncateWords(text, PENDING_MAX) };
  }
  const text = first.toolName === 'Bash' ? `Wants to run \`${first.inputSummary}\`` : `Wants to use ${first.toolName}`;
  return { kind: 'permission', text: truncateWords(text, PENDING_MAX) };
}

export class PermissionBroker extends EventEmitter {
  private readonly parked = new Map<string, Parked>();

  ask(sessionId: string, a: DriverPermissionAsk): Promise<DriverPermissionReply> {
    if (a.signal.aborted) return Promise.resolve({ behavior: 'deny', message: CANCELLED_MESSAGE });
    const request = buildRequest(sessionId, a);
    return new Promise((resolve) => {
      const onAbort = (): void => {
        this.settle(request.id, { behavior: 'deny', message: CANCELLED_MESSAGE }, 'cancelled');
      };
      const settle = (reply: DriverPermissionReply, outcome: ResolvedOutcome): void => {
        a.signal.removeEventListener('abort', onAbort);
        this.parked.delete(request.id);
        resolve(reply);
        this.emit('resolved', { sessionId, requestId: request.id, outcome } satisfies ResolvedEvent);
      };
      this.parked.set(request.id, { request, settle });
      a.signal.addEventListener('abort', onAbort, { once: true });
      this.emit('requested', request);
    });
  }

  /** Answer a parked request; false when it is unknown or already settled. */
  resolve(requestId: string, d: PermissionDecision): boolean {
    const parked = this.parked.get(requestId);
    if (parked === undefined) return false;
    parked.settle(replyFor(parked.request, d), d.decision === 'deny' ? 'denied' : 'allowed');
    return true;
  }

  pendingFor(sessionId: string): PermissionRequest[] {
    return [...this.parked.values()].map((p) => p.request).filter((r) => r.sessionId === sessionId);
  }

  cancelAll(sessionId: string, reason: string): void {
    for (const request of this.pendingFor(sessionId)) this.settle(request.id, { behavior: 'deny', message: reason }, 'cancelled');
  }

  private settle(requestId: string, reply: DriverPermissionReply, outcome: ResolvedOutcome): void {
    this.parked.get(requestId)?.settle(reply, outcome);
  }
}

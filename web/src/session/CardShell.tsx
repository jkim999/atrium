import type { PermissionDecision, PermissionRequest } from '@shared/schema';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { StationGlyph } from './StationGlyph';
import { mayTakeFocus } from './card-focus';
import './cards.css';
import type { Resolution } from './model';

export type Decide = (decision: PermissionDecision) => Promise<void>;

export type CardProps = { request: PermissionRequest; onDecide: Decide };

/** Tracks which action is in flight and what went wrong, so every card behaves the same. */
export function useDecision(onDecide: Decide) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (key: string, decision: PermissionDecision) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    onDecide(decision)
      .catch((cause: unknown) => setError(`${errorMessage(cause)} Your answer was not sent; try again.`))
      .finally(() => setBusy(null));
  };
  return { busy, error, run };
}

export type CardShellProps = {
  title: string;
  kind: PermissionRequest['kind'];
  error: string | null;
  children: ReactNode;
  /** False for a second copy of a card (the Brief's), which never takes focus by itself. */
  takeFocus?: boolean;
};

/**
 * A point on the line where the owner is needed: the amber interchange ring,
 * then what is being asked. It takes focus when it appears unless the owner is
 * typing, has a dialog open, or is already answering another card; then it is
 * announced instead and `⌥A` reaches it.
 */
export function CardShell({ title, kind, error, children, takeFocus = true }: CardShellProps) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (takeFocus && mayTakeFocus()) ref.current?.focus();
    // Decided once, when the card appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <section ref={ref} className="ses-card" data-kind={kind} role="group" aria-label={title} tabIndex={-1}>
      <header className="ses-card__head">
        <StationGlyph outcome="waiting" />
        <h3 className="ses-card__title">{title}</h3>
      </header>
      {children}
      {error && <p className="ses-card__error" role="alert">{error}</p>}
    </section>
  );
}

const WORDS: Record<PermissionRequest['kind'], Record<Resolution, string>> = {
  tool: { allowed: 'Allowed', denied: 'Denied', cancelled: 'Cancelled' },
  question: { allowed: 'Answered', denied: 'Dismissed', cancelled: 'Cancelled' },
  plan: { allowed: 'Approved', denied: 'Kept planning', cancelled: 'Cancelled' },
};

export type ResolvedRecordProps = {
  request: PermissionRequest;
  outcome: Resolution;
  /** For a question: what the owner answered, by question text. */
  answers?: Record<string, string>;
};

/** What a settled request was about: the tool and its input, or for a question the question and the answer given. */
function recordParts(request: PermissionRequest, answers: Record<string, string> | undefined): { subject: string; summary: string } {
  if (request.kind === 'tool') return { subject: request.toolName, summary: request.inputSummary };
  const questions = request.questions ?? [];
  const first = questions[0];
  if (request.kind !== 'question' || !first) {
    const subject = request.title ?? request.toolName;
    return { subject, summary: request.inputSummary === subject || request.inputSummary === request.toolName ? '' : request.inputSummary };
  }
  const given = questions.map((q) => answers?.[q.question]).filter((answer): answer is string => answer !== undefined && answer !== '');
  const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : '';
  return { subject: `${first.question}${more}`, summary: given.join(' · ') };
}

/** What is left of a card once it is settled: one line, nothing to press. */
export function ResolvedRecord({ request, outcome, answers }: ResolvedRecordProps) {
  const { subject, summary } = recordParts(request, answers);
  const prose = request.kind !== 'tool';
  return (
    <p className="ses-card-record" data-resolved={outcome} data-kind={request.kind}>
      <StationGlyph outcome={outcome === 'cancelled' ? 'interrupted' : 'done'} />
      <span className="ses-card-record__outcome">{WORDS[request.kind][outcome]}</span>
      <span className="ses-card-record__subject truncate" data-prose={prose || undefined}>{subject}</span>
      {summary !== '' && <span className="ses-card-record__summary truncate" data-prose={prose || undefined}>{summary}</span>}
      {outcome === 'cancelled' && <span className="ses-card-record__why">the turn ended first</span>}
    </p>
  );
}

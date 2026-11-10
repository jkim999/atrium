import type { PermissionDecision, PermissionRequest } from '@shared/schema';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { StationGlyph } from './StationGlyph';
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
};

/**
 * A point on the line where the owner is needed: the amber interchange ring,
 * then what is being asked. Takes focus when it appears.
 */
export function CardShell({ title, kind, error, children }: CardShellProps) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: false });
  }, []);
  return (
    <section ref={ref} className="card" data-kind={kind} role="group" aria-label={title} tabIndex={-1}>
      <header className="card__head">
        <StationGlyph outcome="waiting" />
        <h3 className="card__title">{title}</h3>
      </header>
      {children}
      {error && <p className="card__error" role="alert">{error}</p>}
    </section>
  );
}

const WORDS: Record<PermissionRequest['kind'], Record<Resolution, string>> = {
  tool: { allowed: 'Allowed', denied: 'Denied', cancelled: 'Cancelled' },
  question: { allowed: 'Answered', denied: 'Dismissed', cancelled: 'Cancelled' },
  plan: { allowed: 'Approved', denied: 'Kept planning', cancelled: 'Cancelled' },
};

export type ResolvedRecordProps = { request: PermissionRequest; outcome: Resolution };

/** What is left of a card once it is settled: one line, nothing to press. */
export function ResolvedRecord({ request, outcome }: ResolvedRecordProps) {
  const subject = request.kind === 'tool' ? request.toolName : (request.title ?? request.toolName);
  return (
    <p className="card-record" data-resolved={outcome} data-kind={request.kind}>
      <StationGlyph outcome={outcome === 'cancelled' ? 'interrupted' : 'done'} />
      <span className="card-record__outcome">{WORDS[request.kind][outcome]}</span>
      <span className="card-record__subject">{subject}</span>
      <span className="card-record__summary truncate">{request.inputSummary}</span>
      {outcome === 'cancelled' && <span className="card-record__why">the turn ended first</span>}
    </p>
  );
}

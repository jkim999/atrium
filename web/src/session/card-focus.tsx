/**
 * Focus and announcement for the cards that wait on the owner. A card takes
 * focus when it appears only if that does not take it from something the owner
 * is typing in; otherwise it is announced and reached with `⌥A` (or `a`).
 */
import type { PermissionRequest } from '@shared/schema';
import { useEffect, useRef } from 'react';
import { focusKeepsKeys } from '../ui/keys';

const CARD = '.ses-cards .ses-card';
const COMPOSER = '.ses-composer__input';

/** True when focus may be moved to a card that has just appeared. */
export function mayTakeFocus(): boolean {
  const active = document.activeElement;
  if (active?.closest('.ses-card')) return false; // a card being answered keeps it
  return !focusKeepsKeys(active);
}

/** Focus the first open card in the conversation and bring it into view. False when there is none. */
export function focusFirstCard(): boolean {
  const card = document.querySelector<HTMLElement>(CARD);
  if (!card) return false;
  card.focus();
  card.scrollIntoView?.({ block: 'nearest' });
  return true;
}

const lostFocus = (): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || !document.contains(active);
};

/**
 * Answering a card replaces it (and the button that had focus) with a one-line
 * record. Put focus somewhere useful instead of leaving it on the page: the
 * next card that waits, else the composer, else the conversation.
 */
export function useFocusAfterSettle(settled: number): void {
  const last = useRef(settled);
  useEffect(() => {
    const before = last.current;
    last.current = settled;
    if (settled <= before || !lostFocus()) return;
    if (focusFirstCard()) return;
    const next = document.querySelector<HTMLElement>(COMPOSER) ?? document.querySelector<HTMLElement>('.ses-conv__scroll');
    next?.focus({ preventScroll: true });
  }, [settled]);
}

const KEY_HINT = 'Press Option A to go to it.';

export function announcement(request: PermissionRequest | undefined): string {
  if (!request) return '';
  if (request.kind === 'question') return `Claude has a question. ${KEY_HINT}`;
  if (request.kind === 'plan') return `Claude proposes a plan and is waiting. ${KEY_HINT}`;
  // The hub already words a permission ("Claude wants to run npm test"); without one, name the tool.
  return `${request.title ?? `Claude is asking for permission to use ${request.toolName}`}. ${KEY_HINT}`;
}

/** A polite live region naming the newest card that waits. Always in the page, so a change is spoken. */
export function CardAnnouncer({ open }: { open: readonly PermissionRequest[] }) {
  return <p className="visually-hidden" role="status" data-card-announcer>{announcement(open.at(-1))}</p>;
}

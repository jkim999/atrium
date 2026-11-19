/**
 * What the open session offers the command palette (fork, rename, pin…). The
 * Session view publishes its actions here while it is on screen; the palette
 * lists them ahead of the app-wide ones and runs them by key.
 */
import { create } from 'zustand';

export type SessionAction = { key: string; label: string; run: () => void };

type SessionActionsState = { actions: readonly SessionAction[] };

export const useSessionActions = create<SessionActionsState>()(() => ({ actions: [] }));

/** Publishes the list; the returned function withdraws it (only if it is still the one published). */
export function publishSessionActions(actions: readonly SessionAction[]): () => void {
  useSessionActions.setState({ actions });
  return () => {
    if (useSessionActions.getState().actions === actions) useSessionActions.setState({ actions: [] });
  };
}

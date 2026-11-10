/** What an item deep in the conversation may ask of the Session view around it. */
import { createContext, useContext } from 'react';

export type VisualRef = { id: string | null; title: string | null };

export type SessionLinks = {
  /** Null outside a Session view (e.g. a component test). */
  sessionId: string | null;
  /** Switch the side panel to the Canvas and select this visual, by id or else by title. */
  showVisual(target: VisualRef): void;
};

const NONE: SessionLinks = { sessionId: null, showVisual: () => {} };

export const SessionLinksContext = createContext<SessionLinks>(NONE);

export function useSessionLinks(): SessionLinks {
  return useContext(SessionLinksContext);
}

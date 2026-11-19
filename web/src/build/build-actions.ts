/** The ways into builds from a session: whether they are switched on, and starting one. */
import { isPlanPath, isSpecPath } from '@shared/build-paths';
import type { Brief } from '@shared/schema';
import { useEffect } from 'react';
import { createBuild } from '../state/builds';
import { useSettings } from '../state/settings';

/** True unless builds and reviews are switched off. Asks the server once if it has not said. */
export function useBuildsOn(): boolean {
  const builds = useSettings((state) => state.builds);
  useEffect(() => {
    if (builds === null) void useSettings.getState().load();
  }, [builds]);
  return builds !== false;
}

export const trackAsBuild = (sessionId: string) => createBuild(sessionId);

/** The session wrote a spec or a plan: it looks like the start of a build. */
export function looksLikeBuild(brief: Brief): boolean {
  return brief.files.some((file) => isSpecPath(file.path) || isPlanPath(file.path));
}

const OFFER_KEY = 'atrium.build-offer-dismissed';

export function offerDismissed(sessionId: string): boolean {
  try {
    return (JSON.parse(localStorage.getItem(OFFER_KEY) ?? '[]') as unknown[]).includes(sessionId);
  } catch {
    return false; // unreadable or blocked storage: the offer is simply shown
  }
}

export function dismissOffer(sessionId: string): void {
  try {
    const seen = JSON.parse(localStorage.getItem(OFFER_KEY) ?? '[]') as unknown[];
    localStorage.setItem(OFFER_KEY, JSON.stringify([...seen.filter((id) => id !== sessionId), sessionId].slice(-200)));
  } catch {
    // storage blocked: the offer comes back on the next visit
  }
}

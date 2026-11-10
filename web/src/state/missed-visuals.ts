/** The visuals of a session that this browser has not shown at their current revision. */
import type { Visual } from '@shared/schema';
import { NEVER_VIEWED, viewedRevision } from './viewed-visuals';

export type MissedVisual = { id: string; title: string; kind: Visual['kind']; what: 'drew' | 'updated' };

/** Claude's drawings the owner has not looked at: never shown here ("drew"), or shown at an older revision ("updated"). */
export function missedVisuals(visuals: readonly Visual[]): MissedVisual[] {
  return visuals.flatMap((visual): MissedVisual[] => {
    const viewed = viewedRevision(visual.sessionId, visual.id);
    if (visual.origin !== 'agent' || viewed >= visual.revision) return [];
    return [{ id: visual.id, title: visual.title, kind: visual.kind, what: viewed === NEVER_VIEWED ? 'drew' : 'updated' }];
  });
}

/** The groups a session can be moved to by hand, as menu items. */
import type { Place, SessionEntry } from '@shared/schema';
import { CircleDot, Hand, type LucideIcon, Moon } from 'lucide-react';

export type PlaceItem = { place: Place; label: string; icon: LucideIcon };

const PLACES: readonly PlaceItem[] = [
  { place: 'needs_you', label: 'Move to Needs you', icon: Hand },
  { place: 'ready', label: 'Move to Ready for you', icon: CircleDot },
  { place: 'quiet', label: 'Move to Quiet', icon: Moon },
];

/** Where it could go from here. A working session is where it is because it is working, so nowhere. */
export function placesFor({ attention }: Pick<SessionEntry, 'attention'>): PlaceItem[] {
  return attention === 'working' ? [] : PLACES.filter(({ place }) => place !== attention);
}

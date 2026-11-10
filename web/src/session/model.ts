/** Pure helpers over the open session's data. No React, no I/O. */
import type { Brief, PermissionRequest, SessionEntry, Station, TimelineItem } from '@shared/schema';

export type Resolution = 'allowed' | 'denied' | 'cancelled';

/** Replace items that share an id in place; append the rest in arrival order. */
export function upsertItems(current: readonly TimelineItem[], incoming: readonly TimelineItem[]): TimelineItem[] {
  const byId = new Map(incoming.map((item) => [item.id, item]));
  const held = new Set(current.map((item) => item.id));
  const replaced = current.map((item) => byId.get(item.id) ?? item);
  const fresh = [...byId.values()].filter((item) => !held.has(item.id));
  return [...replaced, ...fresh];
}

/** Put an older page in front, dropping anything already held. */
export function prependItems(older: readonly TimelineItem[], current: readonly TimelineItem[]): TimelineItem[] {
  const held = new Set(current.map((item) => item.id));
  return [...older.filter((item) => !held.has(item.id)), ...current];
}

function lastStationUuid(items: readonly TimelineItem[]): string {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const uuid = items[i]?.stationUuid;
    if (uuid) return uuid;
  }
  return '';
}

/** Append streamed text to an assistant item; start one if the delta arrived first. */
export function appendDelta(items: readonly TimelineItem[], itemId: string, text: string, now: number): TimelineItem[] {
  if (!items.some((item) => item.id === itemId)) {
    const started: TimelineItem = {
      type: 'assistant_text', id: itemId, stationUuid: lastStationUuid(items), at: now, text, streaming: true,
    };
    return [...items, started];
  }
  return items.map((item) =>
    item.id === itemId && item.type === 'assistant_text' ? { ...item, text: item.text + text, streaming: true } : item);
}

export function upsertRequest(current: readonly PermissionRequest[], request: PermissionRequest): PermissionRequest[] {
  if (!current.some((r) => r.id === request.id)) return [...current, request];
  return current.map((r) => (r.id === request.id ? request : r));
}

export function openRequests(
  permissions: readonly PermissionRequest[], resolutions: Readonly<Record<string, Resolution>>,
): PermissionRequest[] {
  return permissions.filter((request) => resolutions[request.id] === undefined);
}

/**
 * The stations to draw on the header line. The index entry is the authority on
 * whether a turn is running, so the last station's outcome is made to agree
 * with `entry.running` (the composer's Stop state reads the same field).
 */
export function lineStations(brief: Brief, entry: SessionEntry): Station[] {
  const tail = new Map(entry.tail.map((mark) => [mark.uuid, mark]));
  const last = brief.stations.length - 1;
  return brief.stations.map((station, i) => {
    const mark = tail.get(station.uuid);
    const merged = mark ? { ...station, outcome: mark.outcome, seen: mark.seen } : station;
    if (i !== last) return merged;
    if (entry.running) return { ...merged, outcome: 'running' as const };
    return merged.outcome === 'running' ? { ...merged, outcome: 'done' as const } : merged;
  });
}

export function lastUserPrompt(items: readonly TimelineItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.type === 'user' && item.kind === 'prompt') return item.text;
  }
  return null;
}

export function lastErrorNotice(items: readonly TimelineItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.type === 'notice' && item.level === 'error') return item.text;
  }
  return null;
}

/** The label to show for a station: the summary's, when it wrote one, else the derived one. */
export function stationLabel(station: Station, brief: Brief): string {
  return brief.summary?.stationLabels[station.uuid] ?? station.label;
}

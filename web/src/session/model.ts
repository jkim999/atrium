/** Pure helpers over the open session's data. No React, no I/O. */
import type { Brief, PermissionRequest, SessionEntry, Station, TimelineItem } from '@shared/schema';
import { canvasLabel, parseCanvasMessage } from './items/canvas-message';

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

/** Notices the hub writes itself (an interrupt, a driver error); the transcript words the same thing under its own id. */
const isHubNotice = (item: TimelineItem): boolean => item.type === 'notice' && /^(interrupt|error)-/.test(item.id);

const sameNotice = (a: TimelineItem, b: TimelineItem): boolean =>
  a.type === 'notice' && b.type === 'notice' && a.stationUuid === b.stationUuid && a.level === b.level && a.text === b.text;

/**
 * Merge a page refetched after a reconnect into what is held. The page is the
 * server's account of its own range, so it sets the order there: held items
 * older than the page stay in front, the page follows as sent, and held items
 * the page does not know (a message still pending, a reply still streaming,
 * anything newer than the transcript) come after it. A hub-made notice is
 * dropped once the page carries the transcript's copy of it.
 */
export function mergeRefetched(held: readonly TimelineItem[], page: readonly TimelineItem[]): TimelineItem[] {
  if (page.length === 0) return [...held];
  const inPage = new Set(page.map((item) => item.id));
  const firstShared = held.findIndex((item) => inPage.has(item.id));
  const cut = firstShared < 0 ? held.length : firstShared;
  const older = held.slice(0, cut);
  const newer = held.slice(cut).filter((item) => !inPage.has(item.id));
  const twinned = (item: TimelineItem): boolean => isHubNotice(item) && page.some((other) => sameNotice(item, other));
  return [...older.filter((item) => !twinned(item)), ...page, ...newer.filter((item) => !twinned(item))];
}

/** Requests the server no longer holds were dropped while the socket was away: nothing can answer them now. */
export function settleDropped(
  permissions: readonly PermissionRequest[], resolutions: Readonly<Record<string, Resolution>>,
  stillPending: readonly PermissionRequest[],
): Record<string, Resolution> {
  const pending = new Set(stillPending.map((request) => request.id));
  const dropped = permissions.filter((request) => resolutions[request.id] === undefined && !pending.has(request.id));
  return dropped.reduce<Record<string, Resolution>>((acc, request) => ({ ...acc, [request.id]: 'cancelled' }), { ...resolutions });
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
  return brief.stations.map((raw, i) => {
    const station = readable(raw, brief);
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

/**
 * The label to show for a station: the summary's, when it wrote one; for a turn
 * the owner started from the canvas, a short reading of that action instead of
 * the raw `[canvas] …` message; else the derived one.
 */
export function stationLabel(station: Station, brief: Brief): string {
  const written = brief.summary?.stationLabels[station.uuid];
  if (written) return written;
  return station.kind === 'canvas' ? canvasLabel(station.prompt || station.label) : station.label;
}

/** A canvas station with its raw message replaced by what the owner did, for the Line's labels and tips. */
function readable(station: Station, brief: Brief): Station {
  if (station.kind !== 'canvas') return station;
  const message = parseCanvasMessage(station.prompt || station.label);
  return { ...station, label: stationLabel(station, brief), prompt: message.sentence };
}

/**
 * What "since you left" shows for this visit: the turns that ran to an end
 * unseen. A last turn still in progress (running, or waiting on the owner) is
 * left out — it is happening in front of them, not something they missed — so
 * a session opened the moment it starts has no delta at all.
 */
export function snapshotDelta(brief: Brief): Brief['delta'] {
  const delta = brief.delta;
  if (!delta) return null;
  const missed = brief.stations
    .slice(delta.fromStation, delta.fromStation + delta.stations)
    .filter((station) => station.outcome !== 'running' && station.outcome !== 'waiting');
  if (missed.length === delta.stations) return delta;
  if (missed.length === 0) return null;
  return {
    fromStation: delta.fromStation,
    stations: missed.length,
    files: [...new Set(missed.flatMap((station) => station.files))],
    errors: missed.reduce((n, station) => n + station.activity.errors + (station.outcome === 'error' ? 1 : 0), 0),
  };
}

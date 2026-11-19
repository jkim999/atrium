/**
 * The app's single live connection. `startLive()` opens the socket, feeds the
 * session index, mirrors the connection status into it, and refetches the
 * index after a reconnect. Other stores listen with `onServerEvent` and
 * subscribe to a session with `liveSocket()?.subscribe(id)`.
 */
import { type ServerEvent, SessionEntrySchema } from '@shared/schema';
import { api } from '../api/client';
import { type SocketHandle, connectSocket } from '../api/socket';
import { applyBuildEvent } from './builds';
import { useSessions } from './sessions';
import { forgetSessions, pruneViewed, viewedSessionIds } from './viewed-visuals';

type EventListener = (event: ServerEvent) => void;

let socket: SocketHandle | null = null;
let eventListeners: readonly EventListener[] = [];
let reconnectListeners: ReadonlyArray<() => void> = [];

function dispatch(event: ServerEvent): void {
  useSessions.getState().apply(event);
  if (event.type === 'sessions.changed') forgetSessions(event.removed);
  applyBuildEvent(event);
  for (const listener of eventListeners) listener(event);
}

/** Every event from the server, after the session index has applied it. Returns an unsubscribe. */
export function onServerEvent(listener: EventListener): () => void {
  eventListeners = [...eventListeners, listener];
  return () => {
    eventListeners = eventListeners.filter((l) => l !== listener);
  };
}

/** Fires after the socket comes back; refetch whatever you show (spec §6.8). Returns an unsubscribe. */
export function onLiveReconnect(listener: () => void): () => void {
  reconnectListeners = [...reconnectListeners, listener];
  return () => {
    reconnectListeners = reconnectListeners.filter((l) => l !== listener);
  };
}

export function liveSocket(): SocketHandle | null {
  return socket;
}

/** Reconnect now and refetch the index; the Retry action on the unreachable bar. */
export function retryLive(): Promise<void> {
  socket?.retry();
  return useSessions.getState().load();
}

/**
 * Forget which visuals were viewed in sessions that no longer exist. The index
 * shown leaves out archived sessions and batch runs, so before forgetting
 * anything the whole list is asked for, and only when there is a candidate.
 */
async function pruneViewedVisuals(): Promise<void> {
  const { entries, loaded } = useSessions.getState();
  if (!loaded || viewedSessionIds().every((id) => id in entries)) return;
  try {
    const all = SessionEntrySchema.array().parse(await api.get<unknown>('/sessions?include=programmatic,archived'));
    pruneViewed(new Set(all.map((entry) => entry.id)));
  } catch (error) {
    console.warn('[live] could not check which sessions still exist; viewed marks are kept', error);
  }
}

/** Idempotent. Returns a stop function. */
export function startLive(): () => void {
  if (socket) return stopLive;
  const handle = connectSocket(dispatch);
  socket = handle;
  useSessions.getState().setConnection(handle.status());
  handle.onStatus((status) => useSessions.getState().setConnection(status));
  handle.onReconnect(() => {
    void useSessions.getState().load();
    for (const listener of reconnectListeners) listener();
  });
  void useSessions.getState().load().then(pruneViewedVisuals);
  return stopLive;
}

function stopLive(): void {
  socket?.close();
  socket = null;
}

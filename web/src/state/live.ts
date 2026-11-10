/**
 * The app's single live connection. `startLive()` opens the socket, feeds the
 * session index, mirrors the connection status into it, and refetches the
 * index after a reconnect. Other stores listen with `onServerEvent` and
 * subscribe to a session with `liveSocket()?.subscribe(id)`.
 */
import type { ServerEvent } from '@shared/schema';
import { type SocketHandle, connectSocket } from '../api/socket';
import { useSessions } from './sessions';

type EventListener = (event: ServerEvent) => void;

let socket: SocketHandle | null = null;
let eventListeners: readonly EventListener[] = [];
let reconnectListeners: ReadonlyArray<() => void> = [];

function dispatch(event: ServerEvent): void {
  useSessions.getState().apply(event);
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
  void useSessions.getState().load();
  return stopLive;
}

function stopLive(): void {
  socket?.close();
  socket = null;
}

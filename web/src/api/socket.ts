/**
 * The one WebSocket of pushed `ServerEvent`s (spec §6.8, §9).
 * Sends `auth` first on every connection, re-sends subscriptions after a
 * reconnect, and backs off 0.5 → 8 s between attempts.
 *
 * Stubbing seam: pass `WebSocketCtor` (see `fake-socket.ts`), or replace the
 * whole factory with `setSocketFactoryForTests` when testing code that calls
 * `connectSocket` indirectly (e.g. `state/live.ts`).
 */
import { type ClientMessage, type ServerEvent, ServerEventSchema } from '@shared/schema';
import { getToken } from './client';

export type SocketStatus = 'open' | 'connecting' | 'down';

export type SocketHandle = {
  subscribe(sessionId: string): void;
  unsubscribe(sessionId: string): void;
  /** `connecting` only before the first outcome; after any loss it is `down` until open again. */
  status(): SocketStatus;
  /** Reconnect now instead of waiting out the backoff. */
  retry(): void;
  /** Called after every successful re-connection (not the first). Returns an unsubscribe. */
  onReconnect(listener: () => void): () => void;
  /** Called whenever `status()` changes. Returns an unsubscribe. */
  onStatus(listener: (status: SocketStatus) => void): () => void;
  close(): void;
};

export type SocketOptions = {
  url?: string;
  token?: () => string | null;
  WebSocketCtor?: typeof WebSocket;
};

export const BACKOFF_MIN_MS = 500;
export const BACKOFF_MAX_MS = 8000;

export function backoffDelay(attempt: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** attempt);
}

function defaultUrl(): string {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}/ws`;
}

function parseEvent(data: unknown): ServerEvent | null {
  if (typeof data !== 'string') return null;
  try {
    const parsed = ServerEventSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

type Listeners<T> = { add(fn: (v: T) => void): () => void; emit(v: T): void };

function listeners<T>(): Listeners<T> {
  let fns: ReadonlyArray<(v: T) => void> = [];
  return {
    add(fn) {
      fns = [...fns, fn];
      return () => {
        fns = fns.filter((f) => f !== fn);
      };
    },
    emit(v) {
      for (const fn of fns) fn(v);
    },
  };
}

function realConnect(onEvent: (e: ServerEvent) => void, options: SocketOptions = {}): SocketHandle {
  const Ctor = options.WebSocketCtor ?? WebSocket;
  const url = options.url ?? defaultUrl();
  const readToken = options.token ?? getToken;
  const statusListeners = listeners<SocketStatus>();
  const reconnectListeners = listeners<void>();

  let ws: WebSocket | null = null;
  let status: SocketStatus = 'connecting';
  let subscriptions: ReadonlySet<string> = new Set();
  let attempt = 0;
  let everOpened = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const setStatus = (next: SocketStatus) => {
    if (next === status) return;
    status = next;
    statusListeners.emit(next);
  };

  const send = (message: ClientMessage) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(message));
  };

  const handleOpen = () => {
    attempt = 0;
    send({ type: 'auth', token: readToken() ?? '' });
    for (const sessionId of subscriptions) send({ type: 'subscribe', sessionId });
    setStatus('open');
    if (everOpened) reconnectListeners.emit();
    everOpened = true;
  };

  const handleClose = (socket: WebSocket) => {
    if (socket !== ws || closed) return;
    ws = null;
    setStatus('down');
    timer = setTimeout(open, backoffDelay(attempt));
    attempt += 1;
  };

  function open(): void {
    timer = null;
    if (closed) return;
    const socket = new Ctor(url);
    ws = socket;
    socket.onopen = handleOpen;
    socket.onclose = () => handleClose(socket);
    socket.onerror = () => {}; // a failed socket always closes; the close handler owns recovery
    socket.onmessage = (message: MessageEvent) => {
      const event = parseEvent(message.data);
      if (event) onEvent(event);
      else console.warn('[socket] dropped a message that is not a ServerEvent');
    };
  }

  open();

  return {
    subscribe(sessionId) {
      if (subscriptions.has(sessionId)) return;
      subscriptions = new Set([...subscriptions, sessionId]);
      send({ type: 'subscribe', sessionId });
    },
    unsubscribe(sessionId) {
      if (!subscriptions.has(sessionId)) return;
      subscriptions = new Set([...subscriptions].filter((id) => id !== sessionId));
      send({ type: 'unsubscribe', sessionId });
    },
    status: () => status,
    retry() {
      if (closed || ws) return;
      if (timer) clearTimeout(timer);
      open();
    },
    onReconnect: (listener) => reconnectListeners.add(listener),
    onStatus: (listener) => statusListeners.add(listener),
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      const socket = ws;
      ws = null;
      socket?.close();
      setStatus('down');
    },
  };
}

type Connect = typeof realConnect;
let factory: Connect = realConnect;

export function connectSocket(onEvent: (e: ServerEvent) => void, options?: SocketOptions): SocketHandle {
  return factory(onEvent, options);
}

/** Replace the socket factory for a test; pass null to restore the real one. */
export function setSocketFactoryForTests(fake: Connect | null): void {
  factory = fake ?? realConnect;
}

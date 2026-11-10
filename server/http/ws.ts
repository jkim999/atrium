import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { ClientMessageSchema, type Brief, type ServerEvent, type SessionEntry } from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import type { SessionIndex } from '../index/session-index';
import { tokenMatches } from './auth';

export const AUTH_TIMEOUT_MS = 5000;
export const MAX_SUBSCRIPTIONS = 20;
export const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
export const MAX_CLIENT_MESSAGE_BYTES = 16 * 1024;
/** Open sockets in all, and sockets still waiting to authenticate (each lives 5 s at most). */
export const MAX_SOCKETS = 64;
export const MAX_UNAUTHED_SOCKETS = 8;

export const WS_CLOSE = {
  invalidMessage: 4400,
  unauthorized: 4401,
  tooManySubscriptions: 4429,
  tryAgainLater: 1013,
} as const;

export type SocketsOptions = {
  token: string;
  authTimeoutMs?: number;
  maxSubscriptions?: number;
  maxBufferedBytes?: number;
  maxSockets?: number;
  maxUnauthedSockets?: number;
  onSubscribe?: (sessionId: string) => void;
  onUnsubscribe?: (sessionId: string) => void;
  log?: (message: string, err?: unknown) => void;
};

type Client = { ws: WebSocket; authed: boolean; subs: Set<string>; timer: NodeJS.Timeout };

/** The set of connected sockets: auth handshake, subscriptions and event fan-out. */
export class Sockets {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES });
  private readonly clients = new Set<Client>();
  private readonly opts: Required<Omit<SocketsOptions, 'token' | 'log'>> & Pick<SocketsOptions, 'token' | 'log'>;

  constructor(options: SocketsOptions) {
    this.opts = {
      authTimeoutMs: AUTH_TIMEOUT_MS,
      maxSubscriptions: MAX_SUBSCRIPTIONS,
      maxBufferedBytes: MAX_BUFFERED_BYTES,
      maxSockets: MAX_SOCKETS,
      maxUnauthedSockets: MAX_UNAUTHED_SOCKETS,
      onSubscribe: () => {},
      onUnsubscribe: () => {},
      ...options,
    };
  }

  /** Complete an upgrade that already passed the Host/Origin checks. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.adopt(ws));
  }

  /** Send to every authenticated socket. */
  broadcast(e: ServerEvent): void {
    this.deliver(e, (c) => c.authed);
  }

  /** Send to authenticated sockets subscribed to `sessionId`. */
  toSession(sessionId: string, e: ServerEvent): void {
    this.deliver(e, (c) => c.authed && c.subs.has(sessionId));
  }

  /** Number of authenticated sockets. */
  get authedCount(): number {
    return [...this.clients].filter((c) => c.authed).length;
  }

  subscriberCount(sessionId: string): number {
    return [...this.clients].filter((c) => c.authed && c.subs.has(sessionId)).length;
  }

  /** Forward the index's events to the sockets. Returns a function that disconnects them. */
  connectIndex(index: SessionIndex): () => void {
    const changed = (e: { entries: SessionEntry[]; removed: string[] }): void =>
      this.broadcast({ type: 'sessions.changed', entries: e.entries, removed: e.removed });
    const brief = (e: { sessionId: string; brief: Brief }): void =>
      this.toSession(e.sessionId, { type: 'brief.changed', sessionId: e.sessionId, brief: e.brief });
    index.on('changed', changed);
    index.on('brief', brief);
    return () => {
      index.off('changed', changed);
      index.off('brief', brief);
    };
  }

  /** Terminate every socket and stop accepting upgrades. */
  async close(): Promise<void> {
    for (const c of this.clients) {
      clearTimeout(c.timer);
      c.ws.terminate();
    }
    this.clients.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  private deliver(e: ServerEvent, want: (c: Client) => boolean): void {
    const text = JSON.stringify(e);
    for (const c of this.clients) if (want(c)) this.send(c, text);
  }

  private send(c: Client, text: string): void {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    if (c.ws.bufferedAmount + text.length > this.opts.maxBufferedBytes) {
      this.opts.log?.('dropping a websocket whose send buffer is full');
      c.ws.terminate();
      return;
    }
    c.ws.send(text, (err) => {
      if (err) c.ws.terminate();
    });
  }

  private adopt(ws: WebSocket): void {
    const unauthed = this.clients.size - this.authedCount;
    if (this.clients.size >= this.opts.maxSockets || unauthed >= this.opts.maxUnauthedSockets) {
      return void ws.close(WS_CLOSE.tryAgainLater, 'too many sockets');
    }
    const client: Client = {
      ws,
      authed: false,
      subs: new Set(),
      timer: setTimeout(() => ws.close(WS_CLOSE.unauthorized, 'auth timeout'), this.opts.authTimeoutMs),
    };
    client.timer.unref();
    this.clients.add(client);
    ws.on('message', (data, isBinary) => this.onMessage(client, data, isBinary));
    ws.on('error', (err) => this.opts.log?.('websocket error', err));
    ws.on('close', () => this.drop(client));
  }

  private drop(c: Client): void {
    clearTimeout(c.timer);
    if (!this.clients.delete(c)) return;
    for (const id of c.subs) this.release(id);
    c.subs.clear();
  }

  private release(sessionId: string): void {
    if (this.subscriberCount(sessionId) === 0) this.opts.onUnsubscribe(sessionId);
  }

  private onMessage(c: Client, data: unknown, isBinary: boolean): void {
    const parsed = isBinary ? null : parseMessage(String(data));
    if (parsed === null) return void c.ws.close(WS_CLOSE.invalidMessage, 'invalid message');
    if (!c.authed) {
      if (parsed.type !== 'auth' || !tokenMatches(parsed.token, this.opts.token)) {
        return void c.ws.close(WS_CLOSE.unauthorized, 'unauthorized');
      }
      c.authed = true;
      clearTimeout(c.timer);
      return;
    }
    if (parsed.type === 'subscribe') return this.subscribe(c, parsed.sessionId);
    if (parsed.type === 'unsubscribe') return this.unsubscribe(c, parsed.sessionId);
  }

  private subscribe(c: Client, sessionId: string): void {
    if (c.subs.has(sessionId)) return;
    if (!SESSION_ID_RE.test(sessionId)) return void c.ws.close(WS_CLOSE.invalidMessage, 'invalid session id');
    if (c.subs.size >= this.opts.maxSubscriptions) {
      return void c.ws.close(WS_CLOSE.tooManySubscriptions, 'too many subscriptions');
    }
    c.subs.add(sessionId);
    this.opts.onSubscribe(sessionId);
  }

  private unsubscribe(c: Client, sessionId: string): void {
    if (!c.subs.delete(sessionId)) return;
    this.release(sessionId);
  }
}

function parseMessage(text: string): ReturnType<typeof ClientMessageSchema.parse> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const result = ClientMessageSchema.safeParse(raw);
  return result.success ? result.data : null;
}

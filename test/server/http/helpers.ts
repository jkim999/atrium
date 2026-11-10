import { request, type IncomingHttpHeaders } from 'node:http';
import { vi } from 'vitest';
import WebSocket from 'ws';
import { startServer, type RunningServer, type ServerOptions } from '../../../server/main';
import { makeHomes, standardHome, type Homes, type StandardName } from '../../fixtures/homes';

export type TestServer = RunningServer & {
  homes: Homes;
  ids: Record<StandardName, string>;
  /** Authenticated request with the server's token; JSON in, JSON out. */
  api(path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }): Promise<ApiResult>;
  /** Raw request with exactly the given headers (Host and Origin included). */
  raw(path: string, headers?: Record<string, string | undefined>, method?: string): Promise<ApiResult>;
  /** Open a WebSocket to /ws; resolves once connected. */
  connect(headers?: Record<string, string>): Promise<WebSocket>;
  stop(): Promise<void>;
};

export type ApiResult = {
  status: number;
  headers: IncomingHttpHeaders;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- tests probe arbitrary envelope shapes
  text: string;
};

export type StartOptions = ServerOptions & {
  /** Write the standard fixture sessions (default true). */
  standard?: boolean;
  /** Called after the homes exist and before the server starts. */
  setup?: (homes: Homes, ids: Record<StandardName, string>) => void | Promise<void>;
};

/**
 * Start a server on port 0 against fresh temp homes (ATRIUM_CLAUDE_HOME / ATRIUM_HOME point at them),
 * seeded with `standardHome` unless `standard: false`. Call `stop()` in afterEach.
 */
export async function startTestServer(opts: StartOptions = {}): Promise<TestServer> {
  const homes = makeHomes();
  vi.stubEnv('ATRIUM_CLAUDE_HOME', homes.claudeHome);
  vi.stubEnv('ATRIUM_HOME', homes.atriumHome);
  vi.stubEnv('ATRIUM_DRIVER', 'fake');
  const ids = opts.standard === false ? ({} as Record<StandardName, string>) : standardHome(homes.claudeHome);
  await opts.setup?.(homes, ids);
  const { standard: _s, setup: _u, ...serverOptions } = opts;
  const running = await startServer(
    { claudeHome: homes.claudeHome, atriumHome: homes.atriumHome, port: 0, driver: 'fake' },
    { registryPollMs: 500, ...serverOptions },
  );
  const raw: TestServer['raw'] = (path, headers = {}, method = 'GET') =>
    rawRequest(running.port, path, { host: `127.0.0.1:${running.port}`, ...headers }, method);
  return {
    ...running,
    homes,
    ids,
    raw,
    api: (path, init = {}) =>
      rawRequest(
        running.port,
        path,
        {
          host: `127.0.0.1:${running.port}`,
          authorization: `Bearer ${running.token}`,
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...init.headers,
        },
        init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
        init.body === undefined ? undefined : JSON.stringify(init.body),
      ),
    connect: (headers = {}) => connectWs(running.port, headers),
    stop: async () => {
      await running.close();
      vi.unstubAllEnvs();
      homes.cleanup();
    },
  };
}

function rawRequest(
  port: number,
  path: string,
  headers: Record<string, string | undefined>,
  method: string,
  body?: string,
): Promise<ApiResult> {
  const clean = Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined)) as Record<string, string>;
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = request({ host: '127.0.0.1', port, path, method, headers: clean }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          // not JSON (static files)
        }
        settled = true;
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: parsed, text });
      });
    });
    req.on('error', (err) => (settled ? undefined : reject(err)));
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function connectWs(port: number, headers: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`upgrade refused: ${res.statusCode}`)));
  });
}

/** Poll until `probe` returns a truthy value (default 3 s). */
export async function until<T>(probe: () => T | undefined | false | Promise<T | undefined | false>, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`condition not met within ${ms}ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Resolve with the close code of a socket. */
export function closeCode(ws: WebSocket): Promise<number> {
  return new Promise((resolve) => ws.once('close', (code) => resolve(code)));
}

/** Collect the parsed JSON messages a socket receives. */
export function collect(ws: WebSocket): Array<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const got: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  ws.on('message', (d) => got.push(JSON.parse(String(d))));
  return got;
}

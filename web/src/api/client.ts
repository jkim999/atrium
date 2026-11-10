/**
 * REST client. Every `/api` reply is `{ ok: true, data } | { ok: false, error }`;
 * these helpers attach the bearer token, unwrap `data`, and throw `ApiError`.
 *
 * Paths are relative to `/api` (`api.get('/sessions')`); a path that already
 * starts with `/api/` is used as given.
 *
 * Stubbing seam: `setApiForTests({ get, post, ... })` swaps any of the four
 * methods on the shared `api` object and returns a restore function.
 */

export const TOKEN_KEY = 'atrium.token';
const TOKEN_PARAM = 't';

export type ApiErrorInit = { code: string; message: string; status: number; data?: unknown };

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly data?: unknown;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.code = init.code;
    this.status = init.status;
    this.data = init.data;
  }
}

function readStoredToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // storage blocked: treated as "no token", which shows the launch-link page
  }
}

/**
 * Call once at startup. Moves `?t=` from the address bar into sessionStorage
 * (spec §9) and returns the token in effect, or null when there is none.
 */
export function bootstrapToken(): string | null {
  const url = new URL(window.location.href);
  const fromUrl = url.searchParams.get(TOKEN_PARAM);
  if (!fromUrl) return readStoredToken();
  url.searchParams.delete(TOKEN_PARAM);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  try {
    sessionStorage.setItem(TOKEN_KEY, fromUrl);
  } catch {
    return null;
  }
  return fromUrl;
}

export function getToken(): string | null {
  return readStoredToken();
}

export type Api = {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
};

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function resolvePath(path: string): string {
  if (path.startsWith('/api/')) return path;
  return `/api${path.startsWith('/') ? '' : '/'}${path}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function errorFromEnvelope(body: Record<string, unknown>, status: number): ApiError {
  const error = isRecord(body.error) ? body.error : {};
  return new ApiError({
    code: typeof error.code === 'string' ? error.code : 'error',
    message: typeof error.message === 'string' ? error.message : 'The request failed.',
    status,
    data: body.data ?? error.data,
  });
}

async function readEnvelope(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  if (isRecord(body) && typeof body.ok === 'boolean') return body;
  throw new ApiError({
    code: 'bad_response',
    message: `Atrium's server sent a reply the app could not read (HTTP ${response.status}).`,
    status: response.status,
  });
}

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const headers = new Headers({ accept: 'application/json' });
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('content-type', 'application/json');

  let response: Response;
  try {
    response = await fetch(resolvePath(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    console.error(`[api] ${method} ${path} did not reach the server`, cause);
    throw new ApiError({ code: 'network', message: "Can't reach Atrium's server.", status: 0 });
  }

  const envelope = await readEnvelope(response);
  if (envelope.ok === true) return envelope.data as T;
  throw errorFromEnvelope(envelope, response.status);
}

const realApi: Api = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body),
  put: (path, body) => request('PUT', path, body),
  patch: (path, body) => request('PATCH', path, body),
  delete: (path) => request('DELETE', path),
};

let current: Api = realApi;

/** The shared client. Import this; do not call `fetch` directly. */
export const api: Api = {
  get: (path) => current.get(path),
  post: (path, body) => current.post(path, body),
  put: (path, body) => current.put(path, body),
  patch: (path, body) => current.patch(path, body),
  delete: (path) => current.delete(path),
};

/**
 * Replace some or all methods for a test. Unstubbed methods keep hitting
 * `fetch`. Returns a function that restores the real client.
 */
export function setApiForTests(stub: Partial<Api>): () => void {
  current = { ...realApi, ...stub };
  return () => {
    current = realApi;
  };
}

/** A message fit to show beside the control that failed. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const TOKEN_RE = /^[0-9a-f]{64}$/;

/** Extra Host/Origin values accepted only when `ATRIUM_DEV=1` (the Vite dev server proxies here). */
export const DEV_ALLOWED = {
  hosts: ['127.0.0.1:5173', 'localhost:5173'],
  origins: ['http://127.0.0.1:5173', 'http://localhost:5173'],
} as const;

/** Opt-in: only the `dev` script sets ATRIUM_DEV=1, so `npm start` never accepts the dev origins. */
export const isDevMode = (env: NodeJS.ProcessEnv = process.env): boolean => env.ATRIUM_DEV === '1';

/** Read `<atriumHome>/token`, or create it (32 random bytes as hex, mode 0600). */
export async function ensureToken(atriumHome: string): Promise<string> {
  const path = join(atriumHome, 'token');
  const existing = await readValid(path);
  if (existing !== null) return existing;
  await mkdir(atriumHome, { recursive: true, mode: 0o700 });
  // Owner-only: other local users must not list session ids or activity times.
  await chmod(atriumHome, 0o700);
  const token = randomBytes(32).toString('hex');
  try {
    await writeFile(path, `${token}\n`, { mode: 0o600, flag: 'wx' });
    return token;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  // The file exists but did not hold a valid token, or another process won the race.
  const raced = await readValid(path);
  if (raced !== null) return raced;
  await writeFile(path, `${token}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
  return token;
}

async function readValid(path: string): Promise<string | null> {
  let text: string;
  try {
    text = (await readFile(path, 'utf8')).trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  if (!TOKEN_RE.test(text)) return null;
  await chmod(path, 0o600);
  return text;
}

/** Constant-time comparison that does not leak the length either. */
export function tokenMatches(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** `Host` must be exactly 127.0.0.1:<port> or localhost:<port> (or a dev host). Defeats DNS rebinding. */
export function checkHost(header: string | undefined, port: number, devHosts: readonly string[] = []): boolean {
  if (header === undefined) return false;
  const host = header.toLowerCase();
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || devHosts.includes(host);
}

/** An absent `Origin` is fine (non-browser client); a present one must be this server (or a dev origin). */
export function checkOrigin(header: string | undefined, port: number, devOrigins: readonly string[] = []): boolean {
  if (header === undefined) return true;
  const origin = header.toLowerCase();
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}` || devOrigins.includes(origin);
}

export type OriginVerdict = 'ok' | 'bad_host' | 'bad_origin';

export function checkRequest(
  headers: { host?: string; origin?: string },
  port: number,
  dev: boolean,
): OriginVerdict {
  if (!checkHost(headers.host, port, dev ? DEV_ALLOWED.hosts : [])) return 'bad_host';
  if (!checkOrigin(headers.origin, port, dev ? DEV_ALLOWED.origins : [])) return 'bad_origin';
  return 'ok';
}

/** Extract the token from `Authorization: Bearer <token>`; null when absent or malformed. */
export function bearerToken(header: string | undefined): string | null {
  const m = /^Bearer ([^\s]+)$/i.exec(header ?? '');
  return m?.[1] ?? null;
}

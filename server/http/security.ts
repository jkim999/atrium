import type { Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { bearerToken, checkRequest, tokenMatches } from './auth';
import { fail } from './envelope';

/** The page's CSP: WebSocket connections only to this server's own port. */
export const cspFor = (port: number): string =>
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  `font-src 'self' data:; connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}; ` +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

export const MAX_BODY_BYTES = 1024 * 1024;

const isApi = (path: string): boolean => path === '/api' || path.startsWith('/api/');

/** Headers on every response (also error responses). */
export const securityHeaders = (port: number): MiddlewareHandler => async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (isApi(c.req.path)) c.header('Cache-Control', 'no-store');
  if ((c.res.headers.get('content-type') ?? '').startsWith('text/html')) c.header('Content-Security-Policy', cspFor(port));
};

/** Host and Origin checks: everything, including static files. */
export function hostGuard(port: number, dev: boolean): MiddlewareHandler {
  return async (c, next) => {
    const verdict = checkRequest(
      { host: c.req.header('host'), origin: c.req.header('origin') },
      port,
      dev,
    );
    if (verdict === 'bad_host') return fail(c, 403, 'bad_host', 'Host not allowed.');
    if (verdict === 'bad_origin') return fail(c, 403, 'bad_origin', 'Origin not allowed.');
    return next();
  };
}

/** Bearer-token check for `/api/*`. The token is never read from the URL. */
export function tokenGuard(token: string): MiddlewareHandler {
  return async (c, next) => {
    const presented = bearerToken(c.req.header('authorization'));
    if (presented === null || !tokenMatches(presented, token)) {
      return fail(c, 401, 'unauthorized', 'Missing or invalid token.');
    }
    return next();
  };
}

export function installGuards(app: Hono, opts: { port: number; dev: boolean; token: string }): void {
  app.use('*', securityHeaders(opts.port));
  app.use('*', hostGuard(opts.port, opts.dev));
  app.use('/api/*', tokenGuard(opts.token));
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => fail(c, 413, 'too_large', 'Request body is too large.'),
    }),
  );
}

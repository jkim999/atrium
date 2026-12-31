/**
 * Proof that this server holds a home's token, without anyone sending the token: the caller
 * picks a nonce, the server answers with HMAC-SHA256(token, nonce). `npm start` uses it to tell
 * an Atrium already serving this home from something else that happens to hold the port.
 * It is the one route outside `/api` that is not a static file; it needs no token because it
 * reveals none (an HMAC under a 256-bit random key says nothing about the key).
 */
import { createHmac } from 'node:crypto';
import type { Hono } from 'hono';
import { fail } from './envelope';

export const PROOF_PATH = '/atrium/proof';
const NONCE_RE = /^[0-9a-f]{32}$/;

export const proofOf = (token: string, nonce: string): string => createHmac('sha256', token).update(nonce).digest('hex');

export function registerProofRoute(app: Hono, token: string): void {
  app.get(PROOF_PATH, (c) => {
    const nonce = c.req.query('nonce') ?? '';
    if (!NONCE_RE.test(nonce)) return fail(c, 400, 'bad_nonce', 'nonce must be 32 hex characters.');
    c.header('Cache-Control', 'no-store');
    return c.json({ app: 'atrium', proof: proofOf(token, nonce) });
  });
}

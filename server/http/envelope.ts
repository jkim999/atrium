import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ZodType } from 'zod';

export type ApiError = { code: string; message: string };
export type Envelope<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/** An error a route throws on purpose; `app.onError` turns it into the envelope. */
export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function ok<T>(c: Context, data: T, status: ContentfulStatusCode = 200): Response {
  const body: Envelope<T> = { ok: true, data };
  return c.json(body, status);
}

export function fail(c: Context, status: ContentfulStatusCode, code: string, message: string): Response {
  const body: Envelope<never> = { ok: false, error: { code, message } };
  return c.json(body, status);
}

/** Parse a JSON request body with a schema. Bad JSON -> 400 `bad_json`; schema errors reach `onError` as ZodError. */
export async function parseBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'bad_json', 'Request body must be valid JSON.');
  }
  return schema.parse(raw);
}

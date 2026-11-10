/** A refusal from the runner hub, carrying the HTTP status and code the routes answer with. */
export type RunErrorCode =
  | 'not_found' | 'not_live' | 'also_open' | 'live_elsewhere' | 'too_many_running' | 'start_timeout' | 'start_failed';

const STATUS: Record<RunErrorCode, 404 | 409 | 429 | 502 | 504> = {
  not_found: 404,
  not_live: 409,
  also_open: 409,
  live_elsewhere: 409,
  too_many_running: 429,
  start_timeout: 504,
  start_failed: 502,
};

export class RunError extends Error {
  readonly status: 404 | 409 | 429 | 502 | 504;

  constructor(readonly code: RunErrorCode, message: string) {
    super(message);
    this.name = 'RunError';
    this.status = STATUS[code];
  }
}

/** A scripted reviewer for the fake driver, the demo and every test: no model, no network. */
import type { ReviewerId } from '../../shared/schema';
import { isTestRuntime } from '../run/real-sdk-guard';
import type { ReviewInput, ReviewReply } from './prompt';
import { ReviewAborted, type Availability, type Reviewer, type ReviewRun } from './reviewer';

export const FAKE_REVIEW_MS = 600;
export const FAKE_MODEL = 'fake-reviewer';

export type FakeScript = (input: ReviewInput) => ReviewReply | string;

/** First round: four findings on the changed files. A later round: everything fixed, approved. */
export function sampleReview(input: ReviewInput): ReviewReply {
  if (input.prior.length > 0) {
    return { verdict: 'approve', summary: 'The earlier findings are resolved and nothing new stands out.', findings: [], fixed: input.prior.map((f) => f.id) };
  }
  const file = (i: number): { file?: string } => {
    const path = input.diff.files[i % Math.max(input.diff.files.length, 1)];
    return path === undefined ? {} : { file: path };
  };
  return {
    verdict: 'changes',
    summary: 'The change does most of what the spec asks. One path is wrong and one behaviour has no test.',
    fixed: [],
    findings: [
      { severity: 'blocker', title: 'The limit is checked after the request is handled', detail: 'A caller over the limit still gets a full response; only the next call is refused.', ...file(0), line: 12, suggestion: 'Check the bucket before calling the handler.' },
      { severity: 'major', title: 'No test for a caller without a key', detail: 'The spec says anonymous callers are limited by address; nothing exercises that path.', ...file(1) },
      { severity: 'minor', title: 'The window length is written in two places', detail: 'The same 60 seconds appears as a literal twice.', ...file(0), line: 4 },
      { severity: 'minor', title: 'The refusal does not say when to retry', detail: 'A 429 without Retry-After leaves clients guessing.', ...file(0), line: 20, suggestion: 'Set Retry-After from the bucket.' },
    ],
  };
}

export class FakeReviewer implements Reviewer {
  constructor(
    readonly id: ReviewerId,
    private readonly o: { script?: FakeScript; delayMs?: number; availability?: Availability } = {},
  ) {}

  async available(): Promise<Availability> {
    return this.o.availability ?? { ok: true };
  }

  async review(run: ReviewRun): Promise<{ reply: ReviewReply; model: string }> {
    const delay = this.o.delayMs ?? (isTestRuntime() ? 0 : FAKE_REVIEW_MS);
    run.onActivity('git diff');
    await wait(delay, run.signal);
    run.onActivity(`reading ${run.input.diff.files[0] ?? 'the change'}`);
    await wait(delay, run.signal);
    const out = (this.o.script ?? sampleReview)(run.input);
    if (typeof out === 'string') {
      const { parseReview } = await import('./prompt');
      return { reply: parseReview(out), model: FAKE_MODEL };
    }
    return { reply: out, model: FAKE_MODEL };
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ReviewAborted());
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new ReviewAborted());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

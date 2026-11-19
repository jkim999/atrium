/** The seam between the review service and whatever model does the reviewing. */
import type { ReviewerId } from '../../shared/schema';
import type { ReviewInput, ReviewReply } from './prompt';

export type ReviewRun = {
  input: ReviewInput;
  /** The reviewer's own default when absent. */
  model?: string;
  signal: AbortSignal;
  /** One short line on what the reviewer is doing now (a file, a command). */
  onActivity: (text: string) => void;
};

export type Availability = { ok: true } | { ok: false; reason: string };

export interface Reviewer {
  readonly id: ReviewerId;
  /** Installed and signed in. Never a model call. */
  available(): Promise<Availability>;
  review(run: ReviewRun): Promise<{ reply: ReviewReply; model: string }>;
}

export type Reviewers = Record<ReviewerId, Reviewer>;

export class ReviewAborted extends Error {
  constructor() {
    super('The review was cancelled.');
  }
}

/**
 * Codex as a reviewer, through `@openai/codex-sdk` on the owner's own Codex sign-in.
 * It reads; it cannot write, run with approvals, or reach the network.
 */
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ThreadOptions } from '@openai/codex-sdk';
import { assertRealSdkAllowed } from '../run/real-sdk-guard';
import { REVIEW_JSON_SCHEMA, parseReview, reviewPrompt, type ReviewReply } from './prompt';
import { ReviewAborted, type Availability, type Reviewer, type ReviewRun } from './reviewer';

/** What a Codex review may do. Nothing here is the owner's to loosen from the interface. */
export const CODEX_THREAD_OPTIONS = {
  sandboxMode: 'read-only',
  approvalPolicy: 'never',
  networkAccessEnabled: false,
  webSearchMode: 'disabled',
} as const satisfies ThreadOptions;

export const NOT_INSTALLED = 'Codex is not installed. Run `npm install` in Atrium.';
export const NOT_SIGNED_IN = 'Codex is not signed in. Run `npx codex login`.';

const ACTIVITY_MAX = 80;

/** A shell line as the owner would recognise it: without the `zsh -lc '…'` wrapper, and short. */
export function commandActivity(command: string): string {
  const inner = /^\S*sh -l?c ['"]([\s\S]*)['"]$/.exec(command)?.[1] ?? command;
  const line = inner.replace(/\s+/g, ' ').trim();
  return line.length <= ACTIVITY_MAX ? line : `${line.slice(0, ACTIVITY_MAX - 1)}…`;
}

export class CodexReviewer implements Reviewer {
  readonly id = 'codex';

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  async available(): Promise<Availability> {
    try {
      import.meta.resolve('@openai/codex-sdk');
    } catch {
      return { ok: false, reason: NOT_INSTALLED };
    }
    if (this.env.CODEX_API_KEY !== undefined && this.env.CODEX_API_KEY !== '') return { ok: true };
    const home = this.env.CODEX_HOME || join(homedir(), '.codex');
    const signedIn = await access(join(home, 'auth.json')).then(() => true, () => false);
    return signedIn ? { ok: true } : { ok: false, reason: NOT_SIGNED_IN };
  }

  async review(run: ReviewRun): Promise<{ reply: ReviewReply; model: string }> {
    assertRealSdkAllowed('run a Codex review', this.env);
    const { Codex } = await import('@openai/codex-sdk');
    const thread = new Codex().startThread({
      ...CODEX_THREAD_OPTIONS,
      workingDirectory: run.input.cwd,
      ...(run.model !== undefined && { model: run.model }),
    });
    const { events } = await thread.runStreamed(reviewPrompt(run.input), { outputSchema: REVIEW_JSON_SCHEMA, signal: run.signal });
    let last = '';
    try {
      for await (const event of events) {
        if (event.type === 'turn.failed') throw new Error(event.error.message);
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'item.started' && event.item.type === 'command_execution') run.onActivity(commandActivity(event.item.command));
        // Codex may say what it is about to do before it answers: the answer is its last message.
        if (event.type === 'item.completed' && event.item.type === 'agent_message') last = event.item.text;
      }
    } catch (err) {
      if (run.signal.aborted) throw new ReviewAborted();
      throw err;
    }
    if (run.signal.aborted) throw new ReviewAborted();
    return { reply: parseReview(last), model: run.model ?? 'default' };
  }
}

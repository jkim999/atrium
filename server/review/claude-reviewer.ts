/**
 * Claude as a reviewer, through the Agent SDK: headless, not kept as a session,
 * and able to read the repository and nothing else.
 */
import { isAbsolute, relative, resolve } from 'node:path';
import type { Options, query } from '@anthropic-ai/claude-agent-sdk';
import { assertRealSdkAllowed } from '../run/real-sdk-guard';
import { parseReview, reviewPrompt, type ReviewReply } from './prompt';
import { ReviewAborted, type Availability, type Reviewer, type ReviewRun } from './reviewer';

export const CLAUDE_REVIEW_TOOLS = ['Read', 'Grep', 'Glob'] as const;
export const CLAUDE_REVIEW_MODEL = 'opus';
export const CLAUDE_REVIEW_MAX_TURNS = 60;

export type QueryFn = typeof query;

const allowed = (tool: string): boolean => (CLAUDE_REVIEW_TOOLS as readonly string[]).includes(tool);

const OUTSIDE = 'A review reads only inside the repository being reviewed.';

/** The path a reading tool is aimed at, or null when it is aimed at the working directory itself. */
function targetOf(toolName: string, input: unknown): string | null {
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const raw = toolName === 'Read' ? args.file_path : args.path;
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

/** May this tool call go ahead? Only the three reading tools, and only on paths inside `cwd`. */
export function reviewToolAllowed(cwd: string, toolName: string, input: unknown): boolean {
  if (!allowed(toolName)) return false;
  const target = targetOf(toolName, input);
  if (target === null && toolName === 'Read') return false;
  const rel = target === null ? '' : relative(resolve(cwd), resolve(cwd, target));
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  // A glob or grep pattern may not climb out either.
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const pattern = toolName === 'Glob' ? args.pattern : toolName === 'Grep' ? args.glob : undefined;
  return !(typeof pattern === 'string' && (pattern.startsWith('/') || pattern.split(/[\\/]/).includes('..')));
}

/** The options of a review run: three reading tools kept inside the repository, every other tool refused, nothing persisted. */
export function reviewOptions(run: ReviewRun, abortController: AbortController): Options {
  return {
    cwd: run.input.cwd,
    model: run.model ?? CLAUDE_REVIEW_MODEL,
    tools: [...CLAUDE_REVIEW_TOOLS],
    canUseTool: async (toolName, input) =>
      reviewToolAllowed(run.input.cwd, toolName, input)
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: allowed(toolName) ? OUTSIDE : 'A review only reads: Read, Grep and Glob.' },
    // Reading tools are approved without the callback above being asked, so every call is checked here first.
    hooks: {
      PreToolUse: [{
        hooks: [async (hook) => {
          if (hook.hook_event_name !== 'PreToolUse' || reviewToolAllowed(run.input.cwd, hook.tool_name, hook.tool_input)) return {};
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: OUTSIDE } };
        }],
      }],
    },
    settingSources: [],
    persistSession: false,
    maxTurns: CLAUDE_REVIEW_MAX_TURNS,
    abortController,
  };
}

function activityOf(name: string, input: unknown, cwd: string): string | null {
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const text = (key: string): string => (typeof args[key] === 'string' ? (args[key] as string) : '');
  if (name === 'Read') {
    const inside = relative(cwd, text('file_path'));
    return `reading ${inside === '' || inside.startsWith('..') ? text('file_path') : inside}`;
  }
  if (name === 'Grep') return `searching for ${text('pattern')}`;
  if (name === 'Glob') return `listing ${text('pattern')}`;
  return null;
}

export class ClaudeReviewer implements Reviewer {
  readonly id = 'claude';

  /** `queryFn` is injected by tests; the real one is loaded on first use, behind the guard. */
  constructor(private readonly queryFn?: QueryFn) {}

  async available(): Promise<Availability> {
    return { ok: true };
  }

  private async query(): Promise<QueryFn> {
    if (this.queryFn !== undefined) return this.queryFn;
    assertRealSdkAllowed('run a Claude review');
    return (await import('@anthropic-ai/claude-agent-sdk')).query;
  }

  async review(run: ReviewRun): Promise<{ reply: ReviewReply; model: string }> {
    const queryFn = await this.query();
    const abortController = new AbortController();
    const onAbort = (): void => abortController.abort();
    if (run.signal.aborted) throw new ReviewAborted();
    run.signal.addEventListener('abort', onAbort, { once: true });
    let model = run.model ?? CLAUDE_REVIEW_MODEL;
    try {
      for await (const msg of queryFn({ prompt: reviewPrompt(run.input), options: reviewOptions(run, abortController) })) {
        if (msg.type === 'system' && msg.subtype === 'init') model = msg.model;
        if (msg.type === 'assistant') {
          for (const block of msg.message.content) {
            const activity = block.type === 'tool_use' ? activityOf(block.name, block.input, run.input.cwd) : null;
            if (activity !== null) run.onActivity(activity);
          }
        }
        if (msg.type !== 'result') continue;
        if (msg.subtype === 'success' && !msg.is_error) return { reply: parseReview(msg.result), model };
        throw new Error(`The review did not finish (${msg.subtype}).`);
      }
      throw new Error('The review ended without an answer.');
    } catch (err) {
      if (run.signal.aborted) throw new ReviewAborted();
      throw err;
    } finally {
      run.signal.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Transcript entry constructors for the fake CLI. Shapes mirror the fixture builder
 * (test/fixtures/builder.ts), which mirrors real Claude Code files: user prompts with
 * `origin: { kind: 'human' }`, one content block per assistant entry, tool results as
 * `user` entries with a `tool_result` block plus top-level `toolUseResult`.
 * Pure: each returns a new object.
 */
export type Entry = Record<string, unknown>;

export type EntryContext = { sessionId: string; cwd: string; entrypoint: string; version: string };
export type Link = { uuid: string; parentUuid: string | null; at: number };

export const FAKE_MODEL = 'claude-fake-1';
export const FAKE_EFFORT = 'medium';
export const INTERRUPT_TEXT = '[Request interrupted by user]';

function common(ctx: EntryContext, type: string, link: Link): Entry {
  return {
    parentUuid: link.parentUuid,
    isSidechain: false,
    type,
    uuid: link.uuid,
    timestamp: new Date(link.at).toISOString(),
    userType: 'external',
    entrypoint: ctx.entrypoint,
    cwd: ctx.cwd,
    sessionId: ctx.sessionId,
    version: ctx.version,
  };
}

function user(ctx: EntryContext, link: Link, content: unknown, extra: Entry = {}): Entry {
  return { ...common(ctx, 'user', link), promptId: `prompt-${link.uuid.slice(-12)}`, message: { role: 'user', content }, ...extra };
}

function assistant(ctx: EntryContext, link: Link, messageId: string, block: Entry, stopReason: string, extra: Entry = {}, model = FAKE_MODEL): Entry {
  return {
    ...common(ctx, 'assistant', link),
    message: {
      model,
      id: messageId,
      type: 'message',
      role: 'assistant',
      content: [block],
      stop_reason: stopReason,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
    ...(model !== '<synthetic>' && { effort: FAKE_EFFORT }),
    requestId: `req_${messageId.replace(/^msg_/, '')}`,
    ...extra,
  };
}

export const promptEntry = (ctx: EntryContext, link: Link, text: string): Entry =>
  user(ctx, link, text, { permissionMode: 'default', origin: { kind: 'human' } });

export const textEntry = (ctx: EntryContext, link: Link, messageId: string, text: string): Entry =>
  assistant(ctx, link, messageId, { type: 'text', text }, 'end_turn');

export const toolUseEntry = (ctx: EntryContext, link: Link, messageId: string, toolUseId: string, name: string, input: unknown): Entry =>
  assistant(ctx, link, messageId, { type: 'tool_use', id: toolUseId, name, input }, 'tool_use');

export type ToolResultInput = { toolUseId: string; name: string; input: Entry; content: string; isError: boolean; sourceUuid: string };

export function toolResultEntry(ctx: EntryContext, link: Link, r: ToolResultInput): Entry {
  return user(
    ctx,
    link,
    [{ tool_use_id: r.toolUseId, type: 'tool_result', content: r.content, is_error: r.isError }],
    { toolUseResult: toolUseResultOf(r), sourceToolAssistantUUID: r.sourceUuid },
  );
}

export const interruptEntry = (ctx: EntryContext, link: Link): Entry => user(ctx, link, [{ type: 'text', text: INTERRUPT_TEXT }]);

export const apiErrorEntry = (ctx: EntryContext, link: Link, messageId: string, code: string): Entry =>
  assistant(ctx, link, messageId, { type: 'text', text: `API Error: ${code}` }, 'stop_sequence', { error: code, isApiErrorMessage: true }, '<synthetic>');

function toolUseResultOf(r: ToolResultInput): unknown {
  if (r.isError) return `Error: ${r.content}`;
  if (r.name === 'Bash') return { stdout: r.content, stderr: '', interrupted: false, isImage: false, noOutputExpected: false };
  if (r.name === 'AskUserQuestion') return { questions: r.input.questions, answers: r.input.answers ?? {} };
  return { content: r.content };
}

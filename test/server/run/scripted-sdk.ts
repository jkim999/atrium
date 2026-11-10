/**
 * A scripted stand-in for the Agent SDK's `query`: it runs the real SdkSession and LiveMapper
 * with SDK message sequences shaped like a live run (system/init every turn, stream events
 * before each assistant message, user tool_result messages, session_state_changed, result),
 * and records the transcript entries the CLI would write for the same turn, with the same uuids.
 */
import { randomUUID } from 'node:crypto';
import type { CanUseTool, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { RawEntry } from '../../../server/claude/transcript';
import { AsyncQueue } from '../../../server/run/async-queue';
import type { QueryFn } from '../../../server/run/sdk-driver';

type Obj = Record<string, unknown>;

/** One step of a turn: an SDK frame, a permission ask, or a pause. */
export type Step =
  | { kind: 'stream'; event: Obj }
  | { kind: 'assistant'; msgId: string; block: Obj; error?: string; model?: string }
  | { kind: 'tool_result'; toolUseId: string; content: string; isError?: boolean }
  | { kind: 'local_output'; content: string }
  | { kind: 'ask'; toolName: string; input: Obj }
  | { kind: 'wait'; ms: number }
  | { kind: 'result'; subtype: string; isError: boolean; errors?: string[] }
  | { kind: 'state'; state: 'running' | 'idle' };

export type Script = (text: string, ctx: { uuid: string; turn: number }) => Step[];

export type ScriptedSdk = {
  queryFn: QueryFn;
  /** Every frame emitted, in order (all sessions). */
  frames: SDKMessage[];
  /** Transcript entries the CLI would have written, per session id. */
  transcript: Map<string, RawEntry[]>;
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const T0 = Date.parse('2026-11-10T10:00:00.000Z');

class ScriptedQuery {
  private readonly out = new AsyncQueue<SDKMessage>();
  private interrupted = false;
  private closed = false;
  private turn = 0;
  private clock = 0;
  private parent: string | null = null;
  /** Sent messages read from the prompt but not yet run (the CLI's input queue). */
  private inbox: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private inputEnded = false;

  constructor(
    private readonly prompt: AsyncIterable<SDKUserMessage>,
    private readonly options: Options,
    private readonly script: Script,
    private readonly sdk: ScriptedSdk,
  ) {
    void this.run();
  }

  private get sessionId(): string {
    const o = this.options;
    if (o.resume !== undefined && o.forkSession !== true) return o.resume;
    return o.sessionId ?? 'unknown';
  }

  private now(): string {
    this.clock += 1;
    return new Date(T0 + this.clock * 1000).toISOString();
  }

  private emit(m: Obj): void {
    const frame = { session_id: this.sessionId, ...m } as unknown as SDKMessage;
    this.sdk.frames.push(frame);
    this.out.push(frame);
  }

  private write(e: Obj): void {
    const list = this.sdk.transcript.get(this.sessionId) ?? [];
    const uuid = typeof e.uuid === 'string' ? e.uuid : randomUUID();
    this.sdk.transcript.set(this.sessionId, [...list, { parentUuid: this.parent, sessionId: this.sessionId, ...e, uuid } as unknown as RawEntry]);
    this.parent = uuid;
  }

  private init(): void {
    this.emit({ type: 'system', subtype: 'init', uuid: randomUUID(), model: 'claude-sonnet-5-5', cwd: this.options.cwd, tools: [] });
  }

  private async read(): Promise<void> {
    for await (const sent of this.prompt) {
      this.inbox = [...this.inbox, sent];
      this.wake?.();
    }
    this.inputEnded = true;
    this.wake?.();
  }

  private async nextSent(): Promise<SDKUserMessage | null> {
    while (this.inbox.length === 0 && !this.inputEnded && !this.closed) await new Promise<void>((r) => (this.wake = r));
    const [first, ...rest] = this.inbox;
    this.inbox = rest;
    return first ?? null;
  }

  private async run(): Promise<void> {
    void this.read();
    await sleep(1);
    this.init();
    if (this.options.resume !== undefined) this.emit({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: randomUUID() });
    for (let sent = await this.nextSent(); sent !== null && !this.closed; sent = await this.nextSent()) await this.runTurn(sent);
    this.out.end();
  }

  private async runTurn(sent: SDKUserMessage): Promise<void> {
    const uuid = sent.uuid as string;
    const text = typeof sent.message.content === 'string' ? sent.message.content : '';
    this.turn += 1;
    this.interrupted = false;
    this.init();
    this.write({ type: 'user', uuid, timestamp: this.now(), origin: sent.origin, message: { role: 'user', content: text } });
    for (const step of this.script(text, { uuid, turn: this.turn })) {
      if (this.closed) return;
      if (this.interrupted) return this.endInterrupted();
      await this.step(step, uuid);
    }
  }

  private endInterrupted(): void {
    this.write({ type: 'user', timestamp: this.now(), message: { role: 'user', content: '[Request interrupted by user]' } });
    this.emit({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['[ede_diagnostic] result_type=user'], uuid: randomUUID() });
    this.emit({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: randomUUID() });
  }

  private async step(s: Step, sentUuid: string): Promise<void> {
    switch (s.kind) {
      case 'wait': return sleep(s.ms);
      case 'stream': return this.emit({ type: 'stream_event', uuid: randomUUID(), parent_tool_use_id: null, event: s.event, user_message_uuid: sentUuid });
      // With input waiting, the CLI goes straight into the next turn: no idle in between.
      case 'state': return s.state === 'idle' && this.inbox.length > 0 ? undefined : this.emit({ type: 'system', subtype: 'session_state_changed', state: s.state, uuid: randomUUID() });
      case 'result': return this.emit({ type: 'result', subtype: s.subtype, is_error: s.isError, errors: s.errors ?? [], result: '', uuid: randomUUID() });
      case 'ask': return this.ask(s);
      case 'assistant': return this.assistant(s, sentUuid);
      case 'tool_result': return this.toolResult(s);
      case 'local_output': return this.localOutput(s.content);
    }
  }

  private assistant(s: Extract<Step, { kind: 'assistant' }>, sentUuid: string): void {
    const uuid = randomUUID();
    const message = { id: s.msgId, type: 'message', role: 'assistant', model: s.model ?? 'claude-sonnet-5-5', content: [s.block], stop_reason: null };
    const timestamp = this.now();
    this.emit({ type: 'assistant', uuid, parent_tool_use_id: null, message, timestamp, user_message_uuid: sentUuid, ...(s.error !== undefined && { error: s.error }) });
    this.write({ type: 'assistant', uuid, timestamp, message, ...(s.error !== undefined && { isApiErrorMessage: true, error: s.error }) });
  }

  private toolResult(s: Extract<Step, { kind: 'tool_result' }>): void {
    const uuid = randomUUID();
    const message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: s.toolUseId, content: s.content, ...(s.isError === true && { is_error: true }) }] };
    this.emit({ type: 'user', uuid, parent_tool_use_id: null, message });
    this.write({ type: 'user', uuid, timestamp: this.now(), message });
  }

  private localOutput(content: string): void {
    const uuid = randomUUID();
    this.emit({ type: 'system', subtype: 'local_command_output', content, uuid });
    this.write({ type: 'system', subtype: 'local_command', uuid, timestamp: this.now(), content: `<local-command-stdout>${content}</local-command-stdout>` });
  }

  private async ask(s: Extract<Step, { kind: 'ask' }>): Promise<void> {
    const canUseTool = this.options.canUseTool as CanUseTool;
    const controller = new AbortController();
    const opts = { signal: controller.signal, requestId: randomUUID(), toolUseID: randomUUID(), suggestions: [] };
    const r = await canUseTool(s.toolName, s.input, opts as never);
    if (r?.behavior === 'deny') this.interrupted = true;
  }

  // ---- the Query surface SdkSession uses ----
  async interrupt(): Promise<void> {
    this.interrupted = true;
  }

  close(): void {
    this.closed = true;
    this.wake?.();
    this.out.end();
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.out[Symbol.asyncIterator]();
  }
}

export function scriptedSdk(script: Script): ScriptedSdk {
  const sdk: ScriptedSdk = { queryFn: (() => undefined) as unknown as QueryFn, frames: [], transcript: new Map() };
  sdk.queryFn = ((args: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) =>
    new ScriptedQuery(args.prompt, args.options, script, sdk)) as unknown as QueryFn;
  return sdk;
}

// ---- turn builders ----

/** Stream frames then the complete assistant message for one text block. */
export function streamedText(msgId: string, index: number, text: string, first: boolean): Step[] {
  const words = text.split(/(?<= )/);
  return [
    ...(first ? [{ kind: 'stream', event: { type: 'message_start', message: { id: msgId } } } as Step] : []),
    { kind: 'stream', event: { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } },
    ...words.map((w): Step => ({ kind: 'stream', event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text: w } } })),
    { kind: 'stream', event: { type: 'content_block_stop', index } },
    { kind: 'assistant', msgId, block: { type: 'text', text } },
  ];
}

/** A typical turn: thinking, text, a Bash call and its result, a closing reply. */
export function plainTurn(text: string, turn: number, opts: { ask?: boolean; waitMs?: number; idleFirst?: boolean } = {}): Step[] {
  const a = `msg_${turn}_a`;
  const b = `msg_${turn}_b`;
  const tool = `toolu_${turn}`;
  const end: Step[] = [{ kind: 'result', subtype: 'success', isError: false }, { kind: 'state', state: 'idle' }];
  return [
    { kind: 'state', state: 'running' },
    { kind: 'stream', event: { type: 'message_start', message: { id: a } } },
    { kind: 'assistant', msgId: a, block: { type: 'thinking', thinking: 'Considering.' } },
    ...streamedText(a, 1, `Looking at ${text}.`, false),
    { kind: 'stream', event: { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: tool, name: 'Bash', input: {} } } },
    { kind: 'assistant', msgId: a, block: { type: 'tool_use', id: tool, name: 'Bash', input: { command: 'npm test' } } },
    ...(opts.ask === true ? [{ kind: 'ask', toolName: 'Bash', input: { command: 'npm test' } } as Step] : []),
    ...(opts.waitMs !== undefined ? [{ kind: 'wait', ms: opts.waitMs } as Step] : []),
    { kind: 'tool_result', toolUseId: tool, content: 'all passed' },
    ...streamedText(b, 0, `Done: ${text}`, true),
    ...(opts.idleFirst === true ? [...end].reverse() : end),
  ];
}

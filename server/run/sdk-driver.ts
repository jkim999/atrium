/**
 * The real driver: Claude Code through the Agent SDK in streaming-input mode (spec §6.5, §14).
 * Exercised only by the live check (no model calls from tests); its pure parts live in
 * sdk-map.ts and live-map.ts and are unit-tested there.
 */
import {
  createSdkMcpServer, query, tool, type CanUseTool, type Options, type PermissionResult, type Query, type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { AsyncQueue } from './async-queue';
import {
  CANVAS_SERVER, type AgentDriver, type CanvasToolDef, type DriverEvent, type DriverSession, type OneShotOptions, type StartOptions,
} from './driver';
import { LiveMapper } from './live-map';
import { assertRealSdkAllowed } from './real-sdk-guard';
import { StderrRing, crashMessage, isCanvasServer, toPermissionResult, userMessage, wrapHandler } from './sdk-map';

export type QueryFn = typeof query;

function canvasServer(defs: CanvasToolDef[]): NonNullable<Options['mcpServers']> {
  const tools = defs.map((d) => tool(d.name, d.description, d.shape, wrapHandler((args) => d.handler(args))));
  return { [CANVAS_SERVER]: createSdkMcpServer({ name: CANVAS_SERVER, version: '1.0.0', tools, alwaysLoad: true }) };
}

function bridge(o: StartOptions): CanUseTool {
  return async (toolName, input, opts): Promise<PermissionResult> => {
    if (isCanvasServer(opts.mcpServer)) return { behavior: 'allow', updatedInput: input };
    const reply = await o.onPermission({
      id: opts.requestId,
      toolName,
      input,
      ...(opts.title !== undefined && { title: opts.title }),
      ...(opts.description !== undefined && { description: opts.description }),
      allowAlways: opts.suppressAlwaysAllowRule !== true,
      signal: opts.signal,
    });
    return toPermissionResult(reply, input, opts.suggestions);
  };
}

/** Session options; setting sources stay at the default so the session behaves as in the terminal. */
export function sessionOptions(o: StartOptions, onStderr: (data: string) => void): Options {
  return {
    cwd: o.cwd,
    ...(o.resume !== undefined && { resume: o.resume }),
    ...(o.fork === true && { forkSession: true }),
    ...(o.sessionId !== undefined && { sessionId: o.sessionId }),
    ...(o.model !== undefined && { model: o.model }),
    permissionMode: o.permissionMode,
    includePartialMessages: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', ...(o.systemAppend !== '' && { append: o.systemAppend }) },
    ...(o.tools.length > 0 && { mcpServers: canvasServer(o.tools) }),
    canUseTool: bridge(o),
    stderr: onStderr,
  };
}

class SdkSession implements DriverSession {
  private readonly input = new AsyncQueue<SDKUserMessage>();
  private readonly stderr = new StderrRing();
  private readonly mapper = new LiveMapper();
  private readonly q: Query;
  private closedByUs = false;
  readonly events: AsyncIterable<DriverEvent>;

  constructor(queryFn: QueryFn, o: StartOptions) {
    assertRealSdkAllowed('start a session');
    this.q = queryFn({ prompt: this.input, options: sessionOptions(o, (d) => this.stderr.push(d)) });
    this.events = this.pump();
  }

  private async *pump(): AsyncGenerator<DriverEvent> {
    try {
      for await (const msg of this.q) yield* this.mapper.map(msg);
      if (!this.closedByUs) yield { type: 'error', message: crashMessage(this.stderr.lastLine()) };
    } catch (err) {
      if (!this.closedByUs) {
        console.error('atrium: claude code session failed', err, this.stderr.text());
        yield { type: 'error', message: crashMessage(this.stderr.lastLine()) };
      }
    } finally {
      yield { type: 'closed' };
    }
  }

  send(m: { uuid: string; text: string }): void {
    this.mapper.queued(m.uuid);
    this.input.push(userMessage(m));
  }

  async interrupt(): Promise<void> {
    try {
      await this.q.interrupt();
    } catch (err) {
      console.warn('[atrium] interrupt failed:', err);
    }
  }

  close(): void {
    this.closedByUs = true;
    this.input.end();
    this.q.close();
  }
}

export class SdkDriver implements AgentDriver {
  constructor(private readonly queryFn: QueryFn = query) {}

  start(o: StartOptions): DriverSession {
    assertRealSdkAllowed('start a session');
    return new SdkSession(this.queryFn, o);
  }

  async oneShot(o: OneShotOptions): Promise<string> {
    assertRealSdkAllowed('make a one-shot call');
    const abortController = new AbortController();
    const onAbort = (): void => abortController.abort();
    o.signal?.addEventListener('abort', onAbort, { once: true });
    const options: Options = { model: o.model, tools: [], settingSources: [], persistSession: false, maxTurns: 1, abortController };
    try {
      for await (const msg of this.queryFn({ prompt: o.prompt, options })) {
        if (msg.type !== 'result') continue;
        if (msg.subtype === 'success' && !msg.is_error) return msg.result;
        throw new Error(`summary call failed (${msg.subtype})`);
      }
      throw new Error('summary call ended without a result');
    } finally {
      o.signal?.removeEventListener('abort', onAbort);
    }
  }
}

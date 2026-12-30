/**
 * The seam between the runner hub and whatever actually runs a Claude Code session:
 * the Agent SDK (`SdkDriver`) or a scripted stand-in that behaves like the CLI (`FakeDriver`).
 */
import type { z } from 'zod';
import type { PermissionMode, TimelineItem, TurnActivity } from '../../shared/schema';

export type DriverEvent =
  | { type: 'init'; sessionId: string; model?: string }
  | { type: 'items'; items: TimelineItem[] }
  | { type: 'delta'; itemId: string; text: string }
  | { type: 'activity'; activity: Omit<TurnActivity, 'startedAt'> }
  | { type: 'state'; state: 'running' | 'idle' }
  /** The turn answering the sent message with this uuid has started (it is no longer queued). */
  | { type: 'turn_started'; uuid: string }
  | { type: 'error'; message: string }
  | { type: 'closed' };

export type DriverPermissionAsk = {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  title?: string;
  description?: string;
  allowAlways: boolean;
  signal: AbortSignal;
};

export type DriverPermissionReply =
  | { behavior: 'allow'; always: boolean; updatedInput?: Record<string, unknown> }
  | { behavior: 'deny'; message: string };

export type CanvasToolResult = { text: string; isError?: boolean };

export type CanvasToolDef = {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  handler(args: unknown): Promise<CanvasToolResult>;
};

export type StartOptions = {
  cwd: string;
  /** Session id to resume. */
  resume?: string;
  /** With `resume`: continue as a new session (copy of the history) instead of in place. */
  fork?: boolean;
  /** Id for a new session or a fork (the hub generates it so it is known before `init`). */
  sessionId?: string;
  model?: string;
  permissionMode: PermissionMode;
  tools: CanvasToolDef[];
  systemAppend: string;
  onPermission(ask: DriverPermissionAsk): Promise<DriverPermissionReply>;
};

export type SentMessage = { uuid: string; text: string };

export interface DriverSession {
  events: AsyncIterable<DriverEvent>;
  send(m: SentMessage): void;
  interrupt(): Promise<void>;
  close(): void;
}

export type OneShotOptions = { prompt: string; model: string; signal?: AbortSignal };

export interface AgentDriver {
  start(o: StartOptions): DriverSession;
  oneShot(o: OneShotOptions): Promise<string>;
}

/** Canvas tools are served by the in-process MCP server named `atrium`. */
export const CANVAS_SERVER = 'atrium';
export const canvasToolName = (name: string): string => `mcp__${CANVAS_SERVER}__${name}`;

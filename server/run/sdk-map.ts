/**
 * The pure pieces of the SDK driver, kept apart so they can be unit-tested without
 * spawning Claude Code: message construction, permission-result mapping, the canvas
 * tool wrapper and the stderr ring buffer.
 */
import type { UUID } from 'node:crypto';
import type { PermissionResult, PermissionUpdate, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { truncateWords } from '../../shared/text';
import { CANVAS_SERVER, type CanvasToolResult, type DriverPermissionReply, type SentMessage } from './driver';

export const STDERR_BYTES = 4096;
const CRASH_DETAIL_MAX = 200;

/** The message Atrium sends: its own uuid and `origin: { kind: 'human' }` (spec §14). */
export function userMessage(m: SentMessage): SDKUserMessage {
  return {
    type: 'user',
    uuid: m.uuid as UUID,
    parent_tool_use_id: null,
    origin: { kind: 'human' },
    message: { role: 'user', content: m.text },
  };
}

export function toPermissionResult(
  reply: DriverPermissionReply,
  input: Record<string, unknown>,
  suggestions: PermissionUpdate[] | undefined,
): PermissionResult {
  if (reply.behavior === 'deny') return { behavior: 'deny', message: reply.message };
  const always = reply.always && suggestions !== undefined && suggestions.length > 0;
  return { behavior: 'allow', updatedInput: reply.updatedInput ?? input, ...(always && { updatedPermissions: suggestions }) };
}

/** Atrium's own in-process server: trusted by source, never by name alone. */
export function isCanvasServer(server: { name: string; source: string } | undefined): boolean {
  return server?.source === 'sdk' && server.name === CANVAS_SERVER;
}

export function toCallToolResult(r: CanvasToolResult): CallToolResult {
  return { content: [{ type: 'text', text: r.text }], ...(r.isError === true && { isError: true }) };
}

/** A canvas handler as an MCP tool handler; a thrown error becomes an error result. */
export function wrapHandler(handler: (args: unknown) => Promise<CanvasToolResult>): (args: unknown) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return toCallToolResult(await handler(args));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return toCallToolResult({ text: `The tool failed: ${message}`, isError: true });
    }
  };
}

/** The last few KB of the child's stderr. */
export class StderrRing {
  private buffer = '';
  constructor(private readonly max = STDERR_BYTES) {}

  push(chunk: string): void {
    const next = this.buffer + chunk;
    this.buffer = next.length > this.max ? next.slice(next.length - this.max) : next;
  }

  text(): string {
    return this.buffer;
  }

  lastLine(): string | null {
    const lines = this.buffer.split('\n').map((l) => l.trim()).filter((l) => l !== '');
    return lines.at(-1) ?? null;
  }
}

export function crashMessage(lastLine: string | null): string {
  const base = 'Claude Code stopped unexpectedly';
  return lastLine === null ? `${base}.` : `${base}: ${truncateWords(lastLine, CRASH_DETAIL_MAX)}`;
}

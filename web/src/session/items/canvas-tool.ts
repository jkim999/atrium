/** Reads a call to one of Atrium's canvas tools (`mcp__atrium__*`) into what the conversation shows. */
import type { VisualKind } from '@shared/schema';
import type { ToolCall } from '../groups';

export const CANVAS_TOOL_PREFIX = 'mcp__atrium__';

export type CanvasToolInfo = {
  action: 'draw' | 'update' | 'read' | 'other';
  /** The kind drawn, when the tool name says it. */
  kind: VisualKind | null;
  /** "Drew diagram", "Drawing diagram" while running, "Could not draw diagram" when it failed. */
  phrase: string;
  title: string | null;
  /** The visual's id, from the tool's result or its input. */
  visualId: string | null;
};

const KINDS: readonly VisualKind[] = ['diagram', 'plan', 'options', 'sequence', 'table'];
const RESULT_ID = /"id"\s*:\s*"([^"]+)"/;
const SUMMARY_PREFIX = 'canvas: ';

type Words = Record<ToolCall['status'], string>;

function words(action: CanvasToolInfo['action'], kind: VisualKind | null, tool: string): Words {
  if (action === 'draw') return { ok: `Drew ${kind}`, running: `Drawing ${kind}`, error: `Could not draw ${kind}` };
  if (action === 'update') return { ok: 'Updated visual', running: 'Updating visual', error: 'Could not update visual' };
  if (action === 'read') return { ok: 'Read the canvas', running: 'Reading the canvas', error: 'Could not read the canvas' };
  return { ok: `Used the canvas (${tool})`, running: `Using the canvas (${tool})`, error: `Canvas tool ${tool} failed` };
}

function field(input: unknown, key: string): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function isCanvasTool(item: { name: string }): boolean {
  return item.name.startsWith(CANVAS_TOOL_PREFIX);
}

export function readCanvasTool(item: ToolCall): CanvasToolInfo {
  const tool = item.name.slice(CANVAS_TOOL_PREFIX.length);
  const kind = KINDS.find((k) => tool === `draw_${k}`) ?? null;
  const action = kind ? 'draw' : tool === 'update_visual' ? 'update' : tool === 'read_canvas' ? 'read' : 'other';
  const fromSummary = item.summary.startsWith(SUMMARY_PREFIX) ? item.summary.slice(SUMMARY_PREFIX.length) : null;
  return {
    action,
    kind,
    phrase: words(action, kind, tool)[item.status],
    title: field(item.input, 'title') ?? (fromSummary !== null && fromSummary !== tool ? fromSummary : null),
    visualId: (item.status === 'ok' ? RESULT_ID.exec(item.result ?? '')?.[1] : undefined) ?? field(item.input, 'id'),
  };
}

export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export function truncateWords(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = s.slice(0, Math.max(0, max - 1));
  const lastSpace = head.lastIndexOf(' ');
  // a boundary exists only if the char after the cut is also a break or the cut lands on a space
  const cutsMidWord = s[max - 1] !== undefined && s[max - 1] !== ' ';
  const base = lastSpace > 0 && cutsMidWord ? head.slice(0, lastSpace) : head;
  return `${base.trimEnd()}…`;
}

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

export function stripControl(s: string): string {
  return s.replace(CONTROL_RE, '');
}

/** The canvas server's tools; transcripts from before 2026-12-31 name it by Simul's old name. */
const CANVAS_TOOL_RE = /^mcp__(?:simul|atrium)__/;

/** The canvas tool a tool call names (`draw_plan`), or null when it is some other tool. */
export function canvasToolOf(name: string): string | null {
  return CANVAS_TOOL_RE.test(name) ? name.replace(CANVAS_TOOL_RE, '') : null;
}

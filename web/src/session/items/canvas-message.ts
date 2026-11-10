/**
 * Reads the one-line message the server builds for an owner action on a visual
 * (spec §6.7) back into the parts worth showing. Unknown shapes fall back to
 * the text without its `[canvas]` prefix.
 */
export type CanvasMessage = {
  verb: 'Asked' | 'Chose' | 'Edited' | 'Approved' | 'Canvas';
  /** The visual's title, when the message names one. */
  title: string | null;
  /** The element pointed at, e.g. the node's label. */
  target: string | null;
  sentence: string;
};

const PREFIX = /^\[canvas\]\s*/;
const TITLE = /\b(?:diagram|plan|options|sequence|table|visual)\s+"([^"]*)"/i;
const TARGET = /selected the \w+ "([^"]*)"/i;
const EDIT_TAIL = /\s*Treat these as the user['’]s intended design\.?\s*$/;

function after(text: string, marker: string): string | null {
  const at = text.indexOf(marker);
  return at < 0 ? null : text.slice(at + marker.length).trim();
}

export function parseCanvasMessage(raw: string): CanvasMessage {
  const text = raw.replace(PREFIX, '').trim();
  const title = TITLE.exec(text)?.[1] ?? null;
  const target = TARGET.exec(text)?.[1] ?? null;

  const said = after(text, 'says:');
  if (said !== null) return { verb: 'Asked', title, target, sentence: said };
  const changes = after(text, 'Changes:');
  if (changes !== null) return { verb: 'Edited', title, target, sentence: changes.replace(EDIT_TAIL, '') };
  const chose = after(text, ' chose ');
  if (chose !== null) return { verb: 'Chose', title, target, sentence: chose };
  if (/\bapproved\b/i.test(text)) return { verb: 'Approved', title, target, sentence: after(text, 'note:') ?? 'Approved the plan.' };
  return { verb: 'Canvas', title, target, sentence: text };
}

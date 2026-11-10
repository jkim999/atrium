/**
 * Reads the one-line message the server builds for an owner action on a visual
 * (plan Task 7, `feedbackMessage`) back into the parts worth showing. The four
 * forms are fixed; anything else falls back to the text without its prefix.
 */
export type CanvasMessage = {
  verb: 'Asked' | 'Chose' | 'Edited' | 'Approved' | 'Canvas';
  /** The visual's title (for a choice, the question it answers), when the message names one. */
  title: string | null;
  /** The element pointed at, e.g. the node's label. */
  target: string | null;
  /** What the owner said or did, for the conversation. */
  sentence: string;
  /** A short name for the turn, for the line and the station divider. */
  label: string;
};

export const CANVAS_PREFIX = '[canvas]';
export const CANVAS_FALLBACK_LABEL = 'Canvas action';

const PREFIX = /^\[canvas\]\s*/;
const ASK = /^On the \w+ "(.*?)" \(id [^)]*\) the user (?:selected the [\w ]+? "(.*)" and )?says: ([\s\S]*)$/;
const CHOOSE = /^For "(.*)" \(id [^)]*\) the user chose "(.*?)"\.(?: Note: ([\s\S]*))?$/;
const APPROVE = /^The user approved the plan "(.*)" \(id [^)]*\)\.(?: Note: ([\s\S]*))?$/;
const EDITS = /^The user edited the \w+ "(.*)" \(id [^)]*\)\.[\s\S]*?Changes: ([\s\S]*?)(?:\.? Treat these as the user['’]s intended design\.?)?$/;

export function parseCanvasMessage(raw: string): CanvasMessage {
  const text = raw.replace(PREFIX, '').trim();
  const ask = ASK.exec(text);
  if (ask) {
    const [, title = '', target, said = ''] = ask;
    return { verb: 'Asked', title, target: target ?? null, sentence: said, label: `Asked about ${target ?? title}` };
  }
  const choose = CHOOSE.exec(text);
  if (choose) {
    const [, question = '', option = '', note] = choose;
    const sentence = note ? `${option}. ${note}` : option;
    return { verb: 'Chose', title: question, target: null, sentence, label: `Chose ${option}` };
  }
  const approve = APPROVE.exec(text);
  if (approve) {
    const [, title = '', note] = approve;
    return { verb: 'Approved', title, target: null, sentence: note ?? 'Approved the plan.', label: 'Approved the plan' };
  }
  const edits = EDITS.exec(text);
  if (edits) {
    const [, title = '', changes = ''] = edits;
    return { verb: 'Edited', title, target: null, sentence: changes, label: `Sent edits to ${title}` };
  }
  return { verb: 'Canvas', title: null, target: null, sentence: text, label: CANVAS_FALLBACK_LABEL };
}

/** A short human label for a station the owner started from the canvas. */
export function canvasLabel(raw: string): string {
  return parseCanvasMessage(raw).label;
}

/** Any sentence that quotes a raw canvas message (e.g. a standing line built from a label) made readable. */
export function withoutRawCanvas(text: string): string {
  const at = text.indexOf(CANVAS_PREFIX);
  return at < 0 ? text : `${text.slice(0, at)}${canvasLabel(text.slice(at))}`;
}

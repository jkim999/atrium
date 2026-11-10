/**
 * Terminal escape sequences in transcript text (command output, colored prompts).
 * They must go before control characters are stripped: removing only the ESC byte
 * leaves visible debris such as `[2m`.
 */
import { stripControl } from '../../shared/text';

// CSI (`ESC [ params intermediates final`, incl. SGR), OSC (`ESC ] … BEL|ESC \`), and
// two-byte escapes (`ESC` + one of @-Z \ ] ^ _ excluding `[`).
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001B\[[0-?]*[ -/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B[@-Z\\^_]/g;
// Same for 8-bit CSI (U+009B), which stripControl would not remove.
// eslint-disable-next-line no-control-regex
const C1_CSI_RE = /\u009B[0-?]*[ -/]*[@-~]/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, '').replace(C1_CSI_RE, '');
}

/** Transcript text made safe to display: escape sequences, then control characters, removed. */
export function displayText(s: string): string {
  return stripControl(stripAnsi(s));
}

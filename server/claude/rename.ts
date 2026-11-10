/**
 * Rename a session by appending a `custom-title` entry to its transcript, the line Claude Code
 * itself writes. Used when Atrium reads a Claude home other than the SDK's own (tests, the demo,
 * `ATRIUM_CLAUDE_HOME`), where the SDK's `renameSession` would look in the wrong place.
 */
import { appendFile } from 'node:fs/promises';
import type { Config } from '../config';
import { findTranscript } from './paths';

export async function appendCustomTitle(c: Pick<Config, 'claudeHome'>, sessionId: string, title: string): Promise<void> {
  const path = await findTranscript(c, sessionId);
  if (path === null) throw new Error(`No transcript for session ${sessionId}`);
  await appendFile(path, `${JSON.stringify({ type: 'custom-title', customTitle: title, sessionId })}\n`);
}

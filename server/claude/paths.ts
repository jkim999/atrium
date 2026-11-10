import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { SESSION_ID_RE } from '../../shared/text';
import type { Config } from '../config';

export const projectsDir = (c: Pick<Config, 'claudeHome'>): string => join(c.claudeHome, 'projects');
export const registryDir = (c: Pick<Config, 'claudeHome'>): string => join(c.claudeHome, 'sessions');

const cache = new Map<string, string>();

/** A regular file; a symlink is never followed (nor appended to by a rename). */
async function exists(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch {
    return false;
  }
}

/** Locate `<projects>/<slug>/<sessionId>.jsonl`; null for unknown or malformed ids. */
export async function findTranscript(
  c: Pick<Config, 'claudeHome'>,
  sessionId: string,
): Promise<string | null> {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  const root = projectsDir(c);
  const key = `${root}\0${sessionId}`;
  const hit = cache.get(key);
  if (hit !== undefined) {
    if (await exists(hit)) return hit;
    cache.delete(key);
  }
  let slugs: string[];
  try {
    slugs = await readdir(root);
  } catch {
    return null;
  }
  for (const slug of slugs) {
    const candidate = join(root, slug, `${sessionId}.jsonl`);
    if (await exists(candidate)) {
      cache.set(key, candidate);
      return candidate;
    }
  }
  return null;
}

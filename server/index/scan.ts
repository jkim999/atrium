import { readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { SESSION_ID_RE } from '../../shared/text';

export type TranscriptFile = { id: string; path: string; slug: string; mtimeMs: number };

/** `<projects>/<slug>/<id>.jsonl` (directly inside a project dir) -> its parts, else null. */
export function parseTranscriptPath(projects: string, path: string): { id: string; slug: string } | null {
  const parts = relative(projects, path).split(sep);
  const [slug, file] = parts;
  if (parts.length !== 2 || slug === undefined || file === undefined || !file.endsWith('.jsonl')) return null;
  const id = file.slice(0, -'.jsonl'.length);
  return SESSION_ID_RE.test(id) ? { id, slug } : null;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function describe(projects: string, slug: string, name: string): Promise<TranscriptFile | null> {
  const id = name.slice(0, -'.jsonl'.length);
  if (!name.endsWith('.jsonl') || !SESSION_ID_RE.test(id)) return null;
  const path = join(projects, slug, name);
  try {
    const st = await stat(path);
    return st.isFile() ? { id, path, slug, mtimeMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

/** Every session transcript under the projects dir, newest modification first. */
export async function scanTranscripts(projects: string, onlyDir?: string): Promise<TranscriptFile[]> {
  const slugs = onlyDir === undefined ? await listDir(projects) : [relative(projects, onlyDir)].filter((s) => s !== '' && !s.includes(sep));
  const perSlug = await Promise.all(
    slugs.map(async (slug) => {
      const names = await listDir(join(projects, slug));
      return Promise.all(names.map((n) => describe(projects, slug, n)));
    }),
  );
  return perSlug.flat().filter((f): f is TranscriptFile => f !== null).sort((a, b) => b.mtimeMs - a.mtimeMs);
}

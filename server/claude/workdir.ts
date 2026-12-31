/**
 * Where a session's work happened. A transcript records the shell's directory on every entry,
 * and that directory moves: a session started in the home directory works in a project, steps
 * into its subfolders, and may end with the shell somewhere else entirely (the memory folder, a
 * scratch directory). The last directory is therefore not the session's project.
 */
import { homedir } from 'node:os';
import type { RawEntry } from './transcript';

/** A directory needs this share of its subtree's entries recorded in itself to be a project and not a passage. */
const OWN_SHARE_MIN = 0.2;
const UNLOCATED_TYPES: ReadonlySet<string> = new Set(['ai-title', 'custom-title']);

/** A path without its trailing slashes (the root stays `/`). */
const trimmed = (dir: string): string => (dir.length > 1 ? dir.replace(/\/+$/, '') || '/' : dir);

const within = (dir: string, root: string): boolean => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`);

function tally(entries: readonly RawEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const e of entries) {
    if (typeof e.cwd !== 'string' || e.cwd === '' || UNLOCATED_TYPES.has(e.type)) continue;
    const dir = trimmed(e.cwd);
    counts.set(dir, (counts.get(dir) ?? 0) + 1);
  }
  return counts;
}

/**
 * The directory the session mostly worked in: the one whose subtree holds the most entries, among
 * directories that are neither the home directory (or above it) nor a mere passage to deeper ones.
 * When that leaves nothing, the directory used most. Undefined when no entry records a directory.
 */
export function workDirOf(entries: readonly RawEntry[], home: string = homedir()): string | undefined {
  const counts = tally(entries);
  const dirs = [...counts.keys()];
  if (dirs.length <= 1) return dirs[0];
  const base = trimmed(home);
  const own = (dir: string): number => counts.get(dir) ?? 0;
  // Each directory's subtree total, worked out once.
  const subtrees = new Map(dirs.map((dir) => [dir, dirs.reduce((sum, d) => (within(d, dir) ? sum + own(d) : sum), 0)]));
  const subtree = (dir: string): number => subtrees.get(dir) ?? 0;
  const projects = dirs.filter((dir) => !within(base, dir) && own(dir) >= OWN_SHARE_MIN * subtree(dir));
  const [pool, weight] = projects.length > 0 ? [projects, subtree] as const : [dirs, own] as const;
  // Equal weight: the shallower path, which is the project and not one of its folders.
  return pool.reduce((best, dir) => {
    const diff = weight(dir) - weight(best);
    return diff > 0 || (diff === 0 && dir.length < best.length) ? dir : best;
  });
}

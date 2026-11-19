/** The git a build needs: where the work started and what has changed since. Never through a shell. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';

export const GIT_TIMEOUT_MS = 20_000;
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const MAX_UNTRACKED_HASHED = 400;

export type GitErrorCode = 'not_a_repo' | 'bad_ref' | 'no_cwd' | 'git_failed';

export class GitError extends Error {
  constructor(readonly code: GitErrorCode, message: string) {
    super(message);
  }
}

export type Diff = {
  text: string;
  stat: string;
  files: string[];
  hash: string;
  bytes: number;
  insertions: number;
  deletions: number;
};

type Run = { ok: boolean; stdout: string; tooLarge: boolean };

function git(cwd: string, args: readonly string[]): Promise<Run> {
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
    execFile('git', [...args], { cwd, env, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER }, (error, stdout) => {
      const tooLarge = (error as NodeJS.ErrnoException | null)?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
      resolve({ ok: error === null, stdout, tooLarge });
    });
  });
}

async function repoAt(cwd: string): Promise<void> {
  const isDir = await stat(cwd).then((s) => s.isDirectory(), () => false);
  if (!isDir) throw new GitError('no_cwd', 'The directory no longer exists.');
  const inside = await git(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') throw new GitError('not_a_repo', 'Not a git repository.');
}

export async function isRepo(cwd: string): Promise<boolean> {
  return repoAt(cwd).then(() => true, () => false);
}

/** A ref the owner typed: never an option, never a range, never anything with spaces. */
const SAFE_REF_RE = /^(?!-)[\w./@^~-]{1,200}$/;

/** The full commit id a ref names. */
export async function resolveRef(cwd: string, ref: string): Promise<string> {
  await repoAt(cwd);
  if (!SAFE_REF_RE.test(ref) || ref.includes('..')) throw new GitError('bad_ref', `"${ref}" is not a commit.`);
  const found = await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const sha = found.stdout.trim();
  if (!found.ok || !/^[0-9a-f]{40,64}$/.test(sha)) throw new GitError('bad_ref', `"${ref}" is not a commit in this repository.`);
  return sha;
}

const MAINLINES = ['origin/HEAD', 'main', 'master'] as const;

/**
 * Where a build that starts now began: the commit the session's branch left the main line at,
 * or the current commit when it is on the main line. Null outside git or before any commit.
 */
export async function defaultBaseRef(cwd: string, branch: string | undefined): Promise<string | null> {
  if (!(await isRepo(cwd))) return null;
  const head = await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (!head.ok) return null;
  for (const main of MAINLINES) {
    if (branch === undefined || branch === main) break;
    const base = await git(cwd, ['merge-base', 'HEAD', main]);
    const sha = base.stdout.trim();
    if (base.ok && sha !== '' && sha !== head.stdout.trim()) return sha;
  }
  return head.stdout.trim();
}

/** One hash for a change: the diff, the names of new files, and what is in them. */
export function hashChange(diff: string, added: readonly string[], blobs: string): string {
  return createHash('sha256').update(diff).update('\0').update(added.join('\n')).update('\0').update(blobs).digest('hex');
}

function count(stat: string, word: string): number {
  return Number(new RegExp(`(\\d+) ${word}`).exec(stat)?.[1] ?? 0);
}

/** Everything that differs from `baseRef` in the working tree: committed, staged and unstaged, plus new files by name. */
export async function diffSince(cwd: string, baseRef: string): Promise<Diff> {
  const base = await resolveRef(cwd, baseRef);
  const [text, stat, names, untracked] = await Promise.all([
    git(cwd, ['diff', '--no-color', '--no-ext-diff', base, '--']),
    git(cwd, ['diff', '--no-color', '--no-ext-diff', '--stat', base, '--']),
    git(cwd, ['diff', '--no-ext-diff', '--name-only', base, '--']),
    git(cwd, ['ls-files', '--others', '--exclude-standard']),
  ]);
  if (text.tooLarge) throw new GitError('git_failed', 'The diff is too large to review.');
  if (!text.ok || !stat.ok || !names.ok) throw new GitError('git_failed', 'git could not produce the diff.');
  const lines = (s: string): string[] => s.split('\n').filter((line) => line !== '');
  const added = lines(untracked.stdout);
  // New files are not in the diff, so their contents are hashed too: editing one makes a review outdated.
  const blobs = added.length === 0 ? '' : (await git(cwd, ['hash-object', '--', ...added.slice(0, MAX_UNTRACKED_HASHED)])).stdout;
  const summary = stat.stdout.trimEnd().split('\n').at(-1) ?? '';
  const hash = hashChange(text.stdout, added, blobs);
  return {
    text: text.stdout,
    stat: stat.stdout.trimEnd(),
    files: [...new Set([...lines(names.stdout), ...added])],
    hash,
    bytes: Buffer.byteLength(text.stdout),
    insertions: count(summary, 'insertion'),
    deletions: count(summary, 'deletion'),
  };
}

export async function diffHash(cwd: string, baseRef: string): Promise<string> {
  return (await diffSince(cwd, baseRef)).hash;
}

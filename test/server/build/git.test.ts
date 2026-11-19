import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitError, defaultBaseRef, diffHash, diffSince, isRepo, resolveRef } from '../../../server/build/git';

let dir: string;
const run = (...args: string[]): string =>
  execFileSync('git', args, { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }).toString().trim();
const commit = (message: string): string => {
  run('add', '-A');
  run('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message);
  return run('rev-parse', 'HEAD');
};
const code = (p: Promise<unknown>): Promise<unknown> => p.then(() => 'resolved', (e: unknown) => (e instanceof GitError ? e.code : e));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atrium-git-'));
  run('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'one\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('git helpers', () => {
  it('shows committed, uncommitted and new files since the base', async () => {
    const base = commit('init');
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n');
    commit('second');
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n');
    writeFileSync(join(dir, 'new.txt'), 'fresh\n');
    const diff = await diffSince(dir, base);
    expect(diff.text).toContain('+two');
    expect(diff.text).toContain('+three');
    expect(diff.files).toEqual(['a.txt', 'new.txt']);
    expect(diff).toMatchObject({ insertions: 2, deletions: 0 });
    expect(diff.bytes).toBeGreaterThan(0);
  });

  it('gives the same hash until something changes', async () => {
    const base = commit('init');
    writeFileSync(join(dir, 'a.txt'), 'changed\n');
    const first = await diffHash(dir, base);
    expect(await diffHash(dir, base)).toBe(first);
    writeFileSync(join(dir, 'a.txt'), 'changed again\n');
    expect(await diffHash(dir, base)).not.toBe(first);
    writeFileSync(join(dir, 'b.txt'), '');
    expect(await diffHash(dir, base)).not.toBe(first);
  });

  it('has an empty diff when nothing changed', async () => {
    const base = commit('init');
    expect(await diffSince(dir, base)).toMatchObject({ text: '', files: [], bytes: 0 });
  });

  it('names what is wrong with a ref or a directory', async () => {
    commit('init');
    expect(await code(resolveRef(dir, 'deadbeef'))).toBe('bad_ref');
    expect(await code(resolveRef(dir, '--output=/tmp/x'))).toBe('bad_ref');
    expect(await code(resolveRef(dir, 'HEAD..main'))).toBe('bad_ref');
    expect(await code(resolveRef(dir, 'a b'))).toBe('bad_ref');
    expect(await resolveRef(dir, 'HEAD')).toMatch(/^[0-9a-f]{40}$/);
    const plain = mkdtempSync(join(tmpdir(), 'atrium-plain-'));
    expect(await isRepo(plain)).toBe(false);
    expect(await code(diffSince(plain, 'HEAD'))).toBe('not_a_repo');
    rmSync(plain, { recursive: true });
    expect(await code(diffSince(plain, 'HEAD'))).toBe('no_cwd');
    expect(await defaultBaseRef(plain, undefined)).toBeNull();
  });

  it('starts a build where its branch left the main line', async () => {
    const base = commit('init');
    expect(await defaultBaseRef(dir, 'main')).toBe(base);
    run('checkout', '-q', '-b', 'feature');
    expect(await defaultBaseRef(dir, 'feature')).toBe(base);
    writeFileSync(join(dir, 'a.txt'), 'feature\n');
    const tip = commit('work');
    expect(await defaultBaseRef(dir, 'feature')).toBe(base);
    expect(await defaultBaseRef(dir, undefined)).toBe(tip);
  });

  it('has no base before the first commit', async () => {
    expect(await defaultBaseRef(dir, 'main')).toBeNull();
  });
});

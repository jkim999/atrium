import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { readJson, writeJsonAtomic } from '../../../server/store/files';

const Schema = z.object({ n: z.number() });
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atrium-files-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('readJson', () => {
  it('returns the fallback for a missing file without renaming anything', async () => {
    expect(await readJson(join(dir, 'a.json'), Schema, { n: 1 })).toEqual({ n: 1 });
    expect(readdirSync(dir)).toEqual([]);
  });

  it('reads a valid file', async () => {
    writeFileSync(join(dir, 'a.json'), '{"n":5}');
    expect(await readJson(join(dir, 'a.json'), Schema, { n: 1 })).toEqual({ n: 5 });
  });

  it('moves broken JSON aside and returns the fallback', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    writeFileSync(join(dir, 'a.json'), '{nope');
    expect(await readJson(join(dir, 'a.json'), Schema, { n: 1 })).toEqual({ n: 1 });
    expect(readdirSync(dir).some((f) => f.startsWith('a.json.corrupt-'))).toBe(true);
    expect(readdirSync(dir)).not.toContain('a.json');
    expect(warn).toHaveBeenCalled();
  });

  it('moves a file with the wrong shape aside', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    writeFileSync(join(dir, 'a.json'), '{"n":"x"}');
    expect(await readJson(join(dir, 'a.json'), Schema, { n: 2 })).toEqual({ n: 2 });
    expect(readdirSync(dir).filter((f) => f.includes('.corrupt-'))).toHaveLength(1);
  });
});

describe('writeJsonAtomic', () => {
  it('creates parent directories and writes mode 0600', async () => {
    const path = join(dir, 'x', 'y', 'a.json');
    await writeJsonAtomic(path, { n: 1 });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ n: 1 });
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('serialises 20 concurrent writes into one valid, complete value', async () => {
    const path = join(dir, 'a.json');
    const inputs = Array.from({ length: 20 }, (_, i) => ({ n: i, pad: 'z'.repeat(5000) }));
    await Promise.all(inputs.map((v) => writeJsonAtomic(path, v)));
    const result = JSON.parse(readFileSync(path, 'utf8')) as { n: number };
    expect(inputs.map((v) => v.n)).toContain(result.n);
    expect(result).toEqual(inputs[19]);
    expect(readdirSync(dir)).toEqual(['a.json']);
  });

  it('keeps the queue going after a failed write', async () => {
    const path = join(dir, 'blocked', 'a.json');
    writeFileSync(join(dir, 'blocked'), 'file, not a dir');
    await expect(writeJsonAtomic(path, { n: 1 })).rejects.toThrow();
    rmSync(join(dir, 'blocked'));
    await writeJsonAtomic(path, { n: 2 });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ n: 2 });
  });
});

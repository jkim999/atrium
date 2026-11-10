import { appendFileSync, mkdtempSync, renameSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TranscriptReader, parseLine } from '../../../server/claude/transcript';
import { transcript } from '../../fixtures/builder';

describe('parseLine', () => {
  it('skips ignored types without parsing', () => {
    expect(parseLine('{"type":"api-request-blob","hash":"x", NOT JSON')).toBe('skip');
  });
  it('skips ignored types that do parse', () => {
    expect(parseLine('{"type":"cost-state","a":1}')).toBe('skip');
    expect(parseLine('{"parentUuid":null,"type":"attachment"}')).toBe('skip');
    expect(parseLine('{"type":"progress","uuid":"p"}')).toBe('skip'); // prefix path: no parse
  });
  it('returns kept entries', () => {
    expect(parseLine('{"type":"ai-title","aiTitle":"t"}')).toMatchObject({ type: 'ai-title' });
    expect(parseLine('{"parentUuid":null,"type":"user","uuid":"u"}')).toMatchObject({ uuid: 'u' });
  });
  it('flags broken lines', () => {
    expect(parseLine('{')).toBe('bad');
    expect(parseLine('[1]')).toBe('bad');
    expect(parseLine('{"no":"type"}')).toBe('bad');
  });
});

describe('parseLine link stubs', () => {
  it('turns an attachment into a link-only stub without parsing its payload', () => {
    const line =
      '{"parentUuid":"p-1","isSidechain":false,"attachment":{"type":"x","big":"not closed',
      tail = '"},"type":"attachment","uuid":"a-1","timestamp":"t"}';
    // payload is intentionally invalid JSON before the tail: only the fast path can read it
    expect(parseLine(line + tail)).toEqual({ type: 'attachment', uuid: 'a-1', parentUuid: 'p-1', isSidechain: false, linkOnly: true });
  });
  it('keeps link fields of other ignored types that carry a uuid', () => {
    expect(parseLine('{"parentUuid":"p","type":"progress","uuid":"u","logicalParentUuid":"l","big":[1,2]}')).toEqual({
      type: 'progress', uuid: 'u', parentUuid: 'p', logicalParentUuid: 'l', linkOnly: true,
    });
  });
});

describe('TranscriptReader', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'atrium-reader-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const lines = () => transcript().human('a').say('b').human('c').say('d').lines();

  it('incremental read holds a partial last line', async () => {
    const [l1, l2, l3, l4] = lines() as [string, string, string, string];
    const path = join(dir, 's.jsonl');
    const half = Math.floor(l4.length / 2);
    writeFileSync(path, `${l1}\n${l2}\n${l3}\n${l4.slice(0, half)}`);
    const reader = new TranscriptReader(path);
    const first = await reader.read();
    expect(first.entries).toHaveLength(3);
    expect(first.unreadable).toBe(0);
    appendFileSync(path, `${l4.slice(half)}\n`);
    const second = await reader.read();
    expect(second.entries).toHaveLength(4);
    expect(second.unreadable).toBe(0);
    expect(second.changed).toBe(true);
    expect((await reader.read()).changed).toBe(false);
  });

  it('counts unreadable lines and ignores blank and skipped lines', async () => {
    const [l1] = lines() as [string];
    const path = join(dir, 's.jsonl');
    writeFileSync(path, `${l1}\n\n{"type":"api-request-blob","x":\n{broken\n`);
    const result = await new TranscriptReader(path).read();
    expect(result.entries).toHaveLength(1);
    expect(result.unreadable).toBe(1);
  });

  it('accepts a complete final line that lacks a newline', async () => {
    const [l1, l2] = lines() as [string, string];
    const path = join(dir, 's.jsonl');
    writeFileSync(path, `${l1}\n${l2}`);
    const reader = new TranscriptReader(path);
    expect((await reader.read()).entries).toHaveLength(2);
    appendFileSync(path, '\n');
    const again = await reader.read();
    expect(again.entries).toHaveLength(2);
    expect(again.changed).toBe(false);
  });

  it('handles multibyte characters split across reads', async () => {
    const path = join(dir, 's.jsonl');
    const line = transcript().human('héllo wörld ✓').lines()[0] as string;
    const bytes = Buffer.from(`${line}\n`);
    const cut = bytes.indexOf(0xc3) + 1; // inside a two-byte character
    writeFileSync(path, bytes.subarray(0, cut));
    const reader = new TranscriptReader(path);
    expect((await reader.read()).entries).toHaveLength(0);
    appendFileSync(path, bytes.subarray(cut));
    const result = await reader.read();
    expect(result.entries).toHaveLength(1);
    expect(result.unreadable).toBe(0);
  });

  it('resets when the file shrinks', async () => {
    const all = lines();
    const path = join(dir, 's.jsonl');
    writeFileSync(path, `${all.join('\n')}\n`);
    const reader = new TranscriptReader(path);
    expect((await reader.read()).entries).toHaveLength(4);
    writeFileSync(path, `${all[0]}\n`);
    const after = await reader.read();
    expect(after.entries).toHaveLength(1);
    expect(after.changed).toBe(true);
    truncateSync(path, 0);
    expect((await reader.read()).entries).toHaveLength(0);
  });

  it('detects a replaced file of larger size by inode', async () => {
    const path = join(dir, 's.jsonl');
    const a = transcript().human('a').lines();
    writeFileSync(path, `${a.join('\n')}\n`);
    const reader = new TranscriptReader(path);
    expect((await reader.read()).entries).toHaveLength(1);
    const b = transcript().human('x').say('y').human('z').say('w').lines();
    writeFileSync(join(dir, 'other.jsonl'), `${b.join('\n')}\n`);
    renameSync(join(dir, 'other.jsonl'), path);
    const after = await reader.read();
    expect(after.entries).toHaveLength(4);
    expect(after.changed).toBe(true);
  });

  it('reads files larger than one chunk without losing lines', async () => {
    const path = join(dir, 'big.jsonl');
    const b = transcript();
    for (let i = 0; i < 40; i += 1) b.human(`turn ${i} ${'é'.repeat(30000)}`);
    writeFileSync(path, `${b.lines().join('\n')}\n`);
    const result = await new TranscriptReader(path).read();
    expect(result.entries).toHaveLength(40);
    expect(result.unreadable).toBe(0);
  });

  it('returns missing for an absent file and starts over when it reappears', async () => {
    const path = join(dir, 's.jsonl');
    const reader = new TranscriptReader(path);
    expect(await reader.read()).toEqual({ entries: [], unreadable: 0, changed: false, missing: true });
    writeFileSync(path, `${lines().join('\n')}\n`);
    const there = await reader.read();
    expect(there).toMatchObject({ missing: false, changed: true });
    expect(there.entries).toHaveLength(4);
    rmSync(path);
    expect(await reader.read()).toEqual({ entries: [], unreadable: 0, changed: true, missing: true });
    expect((await reader.read()).changed).toBe(false);
    writeFileSync(path, `${lines().slice(0, 2).join('\n')}\n`);
    expect((await reader.read()).entries).toHaveLength(2);
  });
});

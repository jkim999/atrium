import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BIG_FILE_BYTES, ReaderCache, TAIL_BYTES, TailReader, createReader, readOnce, slimEntry } from '../../../server/index/readers';
import { TranscriptReader } from '../../../server/claude/transcript';
import { activeChain } from '../../../server/claude/chain';
import { buildBrief } from '../../../server/brief/digest';
import { transcript } from '../../fixtures/builder';
import { makeHomes, standardHome, STANDARD_IDS } from '../../fixtures/homes';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atrium-readers-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ID = '11111111-1111-4111-8111-111111111111';

describe('TailReader', () => {
  it('reads only the tail of a big file, dropping the partial first line', async () => {
    const b = transcript().human('start');
    for (let i = 0; i < 9000; i += 1) b.say(`filler ${i} ${'x'.repeat(1000)}`);
    const path = join(dir, `${ID}.jsonl`);
    writeFileSync(path, b.lines(ID).join('\n') + '\n');
    const total = b.lines(ID).length;
    const result = await new TailReader(path).read();
    expect(result.missing).toBe(false);
    expect(result.entries.length).toBeGreaterThan(1000);
    expect(result.entries.length).toBeLessThan(total);
    expect(result.unreadable).toBe(0);
    expect(result.entries.at(-1)?.type).toBe('assistant');
    expect(TAIL_BYTES).toBeLessThan(BIG_FILE_BYTES);
  });

  it('is incremental after the first read and holds a partial last line', async () => {
    const b = transcript().human('one').say('two');
    const path = join(dir, `${ID}.jsonl`);
    const lines = b.lines(ID);
    writeFileSync(path, lines.join('\n') + '\n');
    const reader = new TailReader(path);
    expect((await reader.read()).entries).toHaveLength(2);
    b.human('three');
    const added = b.lines(ID).at(-1) as string;
    appendFileSync(path, added.slice(0, 20));
    expect((await reader.read()).changed).toBe(false);
    appendFileSync(path, `${added.slice(20)}\n`);
    const r = await reader.read();
    expect(r.changed).toBe(true);
    expect(r.entries).toHaveLength(3);
  });

  it('reports a missing file and restarts when the file shrinks', async () => {
    const path = join(dir, `${ID}.jsonl`);
    const reader = new TailReader(path);
    expect((await reader.read()).missing).toBe(true);
    writeFileSync(path, transcript().human('a').say('b').lines(ID).join('\n') + '\n');
    expect((await reader.read()).entries).toHaveLength(2);
    writeFileSync(path, transcript().human('a').lines(ID).join('\n') + '\n');
    expect((await reader.read()).entries).toHaveLength(1);
  });
});

describe('createReader and ReaderCache', () => {
  it('chooses the tail reader only above the size limit', () => {
    expect(createReader('x', 10)).toBeInstanceOf(TranscriptReader);
    expect(createReader('x', BIG_FILE_BYTES + 1)).toBeInstanceOf(TailReader);
  });

  it('evicts the least recently used reader', () => {
    const cache = new ReaderCache(2);
    cache.get('a', 'a', 1);
    cache.get('b', 'b', 1);
    cache.get('a', 'a', 1);
    cache.get('c', 'c', 1);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.size).toBe(2);
  });
});

describe('readOnce', () => {
  it('yields the same brief as the incremental reader for every standard session, without tool payloads', async () => {
    const homes = makeHomes();
    try {
      standardHome(homes.claudeHome);
      const { readdirSync } = await import('node:fs');
      for (const [name, id] of Object.entries(STANDARD_IDS)) {
        const slug = readdirSync(join(homes.claudeHome, 'projects')).find((d) =>
          readdirSync(join(homes.claudeHome, 'projects', d)).includes(`${id}.jsonl`)) as string;
        const path = join(homes.claudeHome, 'projects', slug, `${id}.jsonl`);
        const full = await new TranscriptReader(path).read();
        const once = await readOnce(path);
        const brief = (r: typeof full) => buildBrief({
          sessionId: id, chain: activeChain(r.entries), entries: r.entries, unreadable: r.unreadable,
          seenUuid: null, live: null, pending: null, summary: null, originAtrium: true,
        });
        expect(brief(once), name).toEqual(brief(full));
        expect(once.entries.length, name).toBe(full.entries.length);
      }
    } finally {
      homes.cleanup();
    }
  });

  it('reports a missing file and holds back a partial last line', async () => {
    const path = join(dir, `${ID}.jsonl`);
    expect((await readOnce(path)).missing).toBe(true);
    const lines = transcript().human('a').say('b').lines(ID);
    writeFileSync(path, `${lines.join('\n')}\n${(lines[0] as string).slice(0, 30)}`);
    const r = await readOnce(path);
    expect(r.entries).toHaveLength(2);
    expect(r.unreadable).toBe(0);
  });

  it('reads lines longer than its chunk intact', async () => {
    const path = join(dir, `${ID}.jsonl`);
    const b = transcript().human('start').say('y'.repeat(300_000)).say('end');
    writeFileSync(path, `${b.lines(ID).join('\n')}\n`);
    const r = await readOnce(path);
    expect(r.entries).toHaveLength(3);
    expect(r.unreadable).toBe(0);
  });
});

describe('slimEntry', () => {
  it('drops tool payloads and thinking text but keeps ids and error flags', () => {
    const e = {
      type: 'user', uuid: 'u', toolUseResult: { stdout: 'big' },
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'big output' }, { type: 'text', text: 'hi' }] },
    };
    const slim = slimEntry(e);
    expect(slim.toolUseResult).toBeUndefined();
    expect(slim.message).toEqual({ content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: '' }, { type: 'text', text: 'hi' }] });
    expect(e.toolUseResult).toBeDefined();
    expect(slimEntry({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'x', signature: 's' }] } }).message)
      .toEqual({ content: [{ type: 'thinking' }] });
  });
});

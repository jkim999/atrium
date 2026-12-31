import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BIG_FILE_BYTES, ReaderCache, SKELETON_STRING_MAX, TAIL_BYTES, TailReader, createReader, forgetHeads, headOf, headReadCount, readOnce,
  skeletonEntry, slimEntry, type BigLimits,
} from '../../../server/index/readers';
import { TranscriptReader, type RawEntry } from '../../../server/claude/transcript';
import { textOf, toolResultsOf } from '../../../server/brief/stations';
import { activeChain } from '../../../server/claude/chain';
import { buildBrief } from '../../../server/brief/digest';
import { transcript } from '../../fixtures/builder';
import { makeHomes, standardHome, STANDARD_IDS } from '../../fixtures/homes';

/** Limits small enough that a few dozen fixture entries make a "big" file. */
const SMALL: BigLimits = { bigBytes: 12_000, tailBytes: 4_000 };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atrium-readers-'));
  forgetHeads();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ID = '11111111-1111-4111-8111-111111111111';

describe('TailReader', () => {
  it('a big file: every entry is there, the early ones as skeletons and the tail in full', async () => {
    const b = transcript().human('start');
    for (let i = 0; i < 60; i += 1) b.tool('Bash', { command: `echo ${i}` }, `output ${i} ${'x'.repeat(400)}`);
    const path = join(dir, `${ID}.jsonl`);
    writeFileSync(path, b.lines(ID).join('\n') + '\n');
    const total = b.lines(ID).length;
    const result = await new TailReader(path, SMALL).read();
    expect(result).toMatchObject({ missing: false, unreadable: 0, changed: true });
    expect(result.entries).toHaveLength(total);
    const outputs = result.entries.flatMap((e) => toolResultsOf(e)).map((r) => r.content);
    expect(outputs).toHaveLength(60);
    expect(outputs[0]).toBe('');
    expect(outputs.at(-1)).toContain('output 59');
    expect(TAIL_BYTES).toBeLessThan(BIG_FILE_BYTES);
  });

  it('a big file read through the tail reader has the same turns, goal and files as a full read', async () => {
    const b = transcript().human('The real goal of this long session');
    for (let i = 0; i < 12; i += 1) {
      b.tool('Write', { file_path: `/work/demo/f${i}.ts`, content: 'y'.repeat(900) }, 'written').say(`Did step ${i}.`).human(`next ${i}`);
    }
    b.say('All done.');
    const path = join(dir, `${ID}.jsonl`);
    writeFileSync(path, b.lines(ID).join('\n') + '\n');
    const brief = (entries: RawEntry[]) => buildBrief({
      sessionId: ID, chain: activeChain(entries), entries, unreadable: 0, seenUuid: null, live: null, pending: null, summary: null, originAtrium: true,
    });
    const full = brief((await new TranscriptReader(path).read()).entries);
    for (const big of [(await new TailReader(path, SMALL).read()).entries, (await readOnce(path, undefined, SMALL)).entries]) {
      const got = brief(big);
      expect(got.goal).toBe('The real goal of this long session');
      expect(got.stations.map((st) => [st.label, st.outcome, st.toolCalls, st.replyExcerpt])).toEqual(
        full.stations.map((st) => [st.label, st.outcome, st.toolCalls, st.replyExcerpt]),
      );
      expect(got.files).toEqual(full.files);
    }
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

describe('the kept head of a big file', () => {
  const write = (path: string, turns: number): ReturnType<typeof transcript> => {
    const b = transcript().human('start');
    for (let i = 0; i < turns; i += 1) b.say(`reply ${i} ${'z'.repeat(300)}`);
    writeFileSync(path, b.lines(ID).join('\n') + '\n');
    return b;
  };

  it('is read from disk once and reused while the file only grows', async () => {
    const path = join(dir, `${ID}.jsonl`);
    const b = write(path, 80);
    const before = headReadCount();
    const first = await readOnce(path, undefined, SMALL);
    expect(first.entries).toHaveLength(81);
    expect(headReadCount()).toBe(before + 1);
    b.human('one more');
    appendFileSync(path, `${b.lines(ID).at(-1) as string}\n`);
    const second = await readOnce(path, undefined, SMALL);
    expect(second.entries).toHaveLength(82);
    expect(textOf(second.entries.at(-1) as RawEntry)).toBe('one more');
    expect(headReadCount()).toBe(before + 1);
    expect((await new TailReader(path, SMALL).read()).entries).toHaveLength(82);
    expect(headReadCount()).toBe(before + 1);
  });

  it('is read again when the file was replaced, and once the part after it has grown long', async () => {
    const path = join(dir, `${ID}.jsonl`);
    write(path, 80);
    await readOnce(path, undefined, SMALL);
    const before = headReadCount();
    rmSync(path);
    write(path, 90);
    expect((await readOnce(path, undefined, SMALL)).entries).toHaveLength(91);
    expect(headReadCount()).toBe(before + 1);
    const b = write(path, 90);
    for (let i = 0; i < 80; i += 1) b.say(`later ${i} ${'q'.repeat(300)}`);
    writeFileSync(path, b.lines(ID).join('\n') + '\n');
    expect((await readOnce(path, undefined, SMALL)).entries).toHaveLength(171);
    expect(headReadCount()).toBeGreaterThan(before + 1);
  });

  it('is not trusted for a file rewritten in place with other content', async () => {
    const path = join(dir, `${ID}.jsonl`);
    write(path, 80);
    await readOnce(path, undefined, SMALL);
    const before = headReadCount();
    const other = transcript().human('a different session');
    for (let i = 0; i < 85; i += 1) other.say(`other ${i} ${'k'.repeat(300)}`);
    writeFileSync(path, other.lines(ID).join('\n') + '\n'); // same inode, new content
    const again = await readOnce(path, undefined, SMALL);
    expect(textOf(again.entries[0] as RawEntry)).toBe('a different session');
    expect(again.entries).toHaveLength(86);
    expect(headReadCount()).toBe(before + 1);
  });

  it('two readers asking at once share one walk of the file', async () => {
    const path = join(dir, `${ID}.jsonl`);
    write(path, 80);
    const before = headReadCount();
    const [a, b] = await Promise.all([readOnce(path, undefined, SMALL), new TailReader(path, SMALL).read()]);
    expect(a.entries).toHaveLength(81);
    expect(b.entries).toHaveLength(81);
    expect(headReadCount()).toBe(before + 1);
  });

  it('a last line longer than the tail is kept as a skeleton, never read whole', async () => {
    const path = join(dir, `${ID}.jsonl`);
    const b = transcript().human('start');
    for (let i = 0; i < 40; i += 1) b.say(`reply ${i} ${'z'.repeat(300)}`);
    b.tool('Write', { file_path: '/work/demo/big.ts', content: 'B'.repeat(SMALL.tailBytes * 3) }, 'written');
    const lines = b.lines(ID);
    // The giant tool call is the last line: its result is left off, so nothing follows it.
    writeFileSync(path, `${lines.slice(0, -1).join('\n')}\n`);
    for (const read of [await readOnce(path, undefined, SMALL), await new TailReader(path, SMALL).read()]) {
      expect(read.entries).toHaveLength(lines.length - 1);
      const last = read.entries.at(-1) as RawEntry;
      const input = ((last.message as { content: { input: { content: string } }[] }).content[0] as { input: { content: string } }).input;
      expect(input.content).toHaveLength(SKELETON_STRING_MAX + 1);
    }
  });

  it('a file under the limit has no head and is read whole', async () => {
    const path = join(dir, `${ID}.jsonl`);
    write(path, 3);
    const before = headReadCount();
    expect(await headOf(path, 100, 1, SMALL)).toBeNull();
    expect((await readOnce(path, undefined, SMALL)).entries).toHaveLength(4);
    expect(headReadCount()).toBe(before);
  });
});

describe('skeletonEntry', () => {
  it('cuts long strings in a tool input, drops image data, and keeps prompts and replies whole', () => {
    const long = 'w'.repeat(SKELETON_STRING_MAX + 500);
    const call = skeletonEntry({
      type: 'assistant',
      message: { content: [{ type: 'text', text: long }, { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/a.ts', content: long, nested: [{ body: long }] } }] },
    });
    const [text, tool] = (call.message as { content: { text?: string; input?: { file_path: string; content: string; nested: { body: string }[] } }[] }).content;
    expect(text?.text).toHaveLength(long.length);
    expect(tool?.input?.file_path).toBe('/a.ts');
    expect(tool?.input?.content).toHaveLength(SKELETON_STRING_MAX + 1);
    expect(tool?.input?.nested[0]?.body).toHaveLength(SKELETON_STRING_MAX + 1);
    const prompt = skeletonEntry({
      type: 'user', message: { content: [{ type: 'text', text: long }, { type: 'image', source: { type: 'base64', data: long } }] },
    });
    expect((prompt.message as { content: unknown[] }).content).toEqual([{ type: 'text', text: long }, { type: 'image' }]);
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

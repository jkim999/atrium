import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activeChain, metaOf } from '../../../server/claude/chain';
import { TranscriptReader, type RawEntry } from '../../../server/claude/transcript';
import { transcript } from '../../fixtures/builder';
import { STANDARD_IDS, makeHomes, standardHome, type Homes } from '../../fixtures/homes';
import { findTranscript } from '../../../server/claude/paths';

let homes: Homes;
beforeAll(() => {
  homes = makeHomes();
  standardHome(homes.claudeHome);
});
afterAll(() => homes.cleanup());

async function load(name: keyof typeof STANDARD_IDS): Promise<RawEntry[]> {
  const path = await findTranscript(homes, STANDARD_IDS[name]);
  expect(path).not.toBeNull();
  return (await new TranscriptReader(path as string).read()).entries;
}

const humanUuids = (chain: RawEntry[]) =>
  chain.filter((e) => e.type === 'user' && (e.origin as { kind?: string } | undefined)?.kind === 'human').map((e) => e.uuid);

describe('activeChain', () => {
  it('drops the abandoned branch of a rewind', async () => {
    const b = transcript();
    b.human('first').say('r').human('abandoned').say('r').rewindTo(0).say('retry').human('replacement').say('r');
    const [first, abandoned, replacement] = b.uuids;
    const lines = b.lines().map((l) => JSON.parse(l) as RawEntry);
    const ids = humanUuids(activeChain(lines));
    expect(ids).toEqual([first, replacement]);
    expect(ids).not.toContain(abandoned);
  });

  it('keeps all four human turns across a compaction, in order', async () => {
    const entries = await load('compacted');
    const chain = activeChain(entries);
    const expected = entries
      .filter((e) => e.type === 'user' && (e.origin as { kind?: string } | undefined)?.kind === 'human')
      .map((e) => e.uuid);
    expect(expected).toHaveLength(4);
    expect(humanUuids(chain)).toEqual(expected);
    expect(chain.some((e) => e.subtype === 'compact_boundary')).toBe(true);
  });

  it('excludes sidechain entries', async () => {
    const entries = await load('sidechain');
    expect(entries.filter((e) => e.isSidechain === true)).toHaveLength(3);
    expect(activeChain(entries).some((e) => e.isSidechain === true)).toBe(false);
  });

  it('uses the standard rewound session', async () => {
    const entries = await load('rewound');
    const ids = humanUuids(activeChain(entries));
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('returns [] for no entries and survives parent cycles', () => {
    expect(activeChain([])).toEqual([]);
    const a: RawEntry = { type: 'user', uuid: 'a', parentUuid: 'b' };
    const b: RawEntry = { type: 'user', uuid: 'b', parentUuid: 'a' };
    expect(activeChain([a, b])).toHaveLength(2);
  });

  it('is not tripped by trailing titles that have no uuid', async () => {
    const entries = [...(await load('plain')), { type: 'ai-title', aiTitle: 'x' } as RawEntry];
    expect(activeChain(entries).length).toBeGreaterThan(5);
  });
});

describe('metaOf', () => {
  it('reads titles, location and time span', async () => {
    const meta = metaOf(await load('plain'));
    expect(meta).toMatchObject({ aiTitle: 'Tidy the app module', cwd: '/work/alpha', branch: 'main', entrypoint: 'cli' });
    expect(meta.firstAt).toBe(Date.parse('2026-11-01T10:00:00.000Z'));
    expect(meta.lastAt).toBeGreaterThan(meta.firstAt as number);
  });
  it('reads a custom title and the programmatic entrypoint', async () => {
    expect(metaOf(await load('recap')).customTitle).toBe('Recap demo');
    expect(metaOf(await load('programmatic')).entrypoint).toBe('sdk-cli');
  });
  it('returns {} for nothing', () => expect(metaOf([])).toEqual({}));
});

describe('fixture builder shape', () => {
  const parse = (b: ReturnType<typeof transcript>) => b.lines().map((l) => JSON.parse(l) as Record<string, any>);

  it('marks typed prompts with origin and chains parents', () => {
    const e = parse(transcript().human('hi').say('yo'));
    expect(e[0]?.origin).toEqual({ kind: 'human' });
    expect(e[1]?.origin).toBeUndefined();
    expect(e[1]?.parentUuid).toBe(e[0]?.uuid);
    expect(e[0]?.parentUuid).toBeNull();
    expect(e[0]?.uuid).toBe('00000000-0000-4000-8000-000000000001');
    expect(e[1]?.timestamp).toBe('2026-11-01T10:00:10.000Z');
  });

  it('emits tool results as user entries with toolUseResult', () => {
    const e = parse(transcript().human('x').tool('Bash', { command: 'ls' }, 'out'));
    expect(e[1]?.message.content[0]).toMatchObject({ type: 'tool_use', name: 'Bash' });
    expect(e[2]?.type).toBe('user');
    expect(e[2]?.message.content[0]).toMatchObject({ type: 'tool_result', is_error: false });
    expect(e[2]?.message.content[0].tool_use_id).toBe(e[1]?.message.content[0].id);
    expect(e[2]?.toolUseResult).toBeDefined();
    expect(e[2]?.origin).toBeUndefined();
  });

  it('leaves an unanswered call without a result and marks errors', () => {
    expect(parse(transcript().tool('Bash', {}))).toHaveLength(1);
    const err = parse(transcript().tool('Bash', {}, 'boom', { error: true }));
    expect(err[1]?.message.content[0].is_error).toBe(true);
  });

  it('shares a message id only inside sameMessage', () => {
    const e = parse(transcript().sameMessage((b) => b.say('one').say('two')).say('three'));
    expect(e[0]?.message.id).toBe(e[1]?.message.id);
    expect(e[2]?.message.id).not.toBe(e[0]?.message.id);
    expect(e[0]?.message.id).toMatch(/^msg_/);
  });

  it('builds compaction, api error, away summary and command entries', () => {
    const e = parse(transcript().human('a').compact('sum').apiError('rate_limit').awaySummary('away').command('/help', '', 'ok'));
    const boundary = e[1];
    expect(boundary).toMatchObject({ type: 'system', subtype: 'compact_boundary', parentUuid: null, logicalParentUuid: e[0]?.uuid });
    expect(e[2]).toMatchObject({ isCompactSummary: true, parentUuid: boundary?.uuid });
    expect(e[3]).toMatchObject({ isApiErrorMessage: true, error: 'rate_limit' });
    expect(e[4]).toMatchObject({ subtype: 'away_summary', content: 'away' });
    expect(e[5]?.message.content).toContain('<command-name>/help</command-name>');
    expect(e[6]?.message.content).toContain('<local-command-stdout>ok');
  });

  it('writes truncated files whose last line has no newline', () => {
    const path = transcript().human('a').say('b').write(homes.claudeHome, '12345678-1234-4234-8234-123456789012', { truncateLast: true });
    const text = readFileSync(path, 'utf8');
    expect(text.endsWith('\n')).toBe(false);
    expect(text.split('\n')).toHaveLength(2);
  });
});

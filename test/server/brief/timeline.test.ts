import { describe, expect, it } from 'vitest';
import { RESULT_CAP, entriesToTimeline, toolSummary } from '../../../server/brief/timeline';
import { TimelineItemSchema, type TimelineItem } from '../../../shared/schema';
import { transcript } from '../../fixtures/builder';
import { fromBuilder, loadStandard, useStandardHome } from './helpers';

const homes = useStandardHome();
type Of<T extends TimelineItem['type']> = Extract<TimelineItem, { type: T }>;
const ofType = <T extends TimelineItem['type']>(items: TimelineItem[], t: T): Of<T>[] =>
  items.filter((i): i is Of<T> => i.type === t);

describe('entriesToTimeline', () => {
  it('plain → user items per station, tools resolved ok, every item schema-valid', async () => {
    const { chain } = await loadStandard(homes(), 'plain');
    const items = entriesToTimeline(chain);
    for (const i of items) expect(TimelineItemSchema.parse(i)).toBeTruthy();
    const users = ofType(items, 'user');
    expect(users).toHaveLength(3);
    expect(users.every((u) => u.id === u.stationUuid && u.kind === 'prompt')).toBe(true);
    const tools = ofType(items, 'tool');
    expect(tools.map((t) => t.name)).toEqual(['Edit', 'Edit', 'Bash', 'Read', 'Read', 'Grep', 'Edit']);
    expect(tools.every((t) => t.status === 'ok' && t.id.startsWith('toolu_'))).toBe(true);
    expect(tools[2]).toMatchObject({ summary: 'npm test', result: '12 passed' });
    expect(tools[3]?.stationUuid).toBe(users[1]?.id);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
  });

  it('stations after compaction → one "Context compacted" notice, summary not shown', async () => {
    const { chain } = await loadStandard(homes(), 'compacted');
    const items = entriesToTimeline(chain);
    const notices = ofType(items, 'notice');
    expect(notices.filter((n) => n.text === 'Context compacted')).toHaveLength(1);
    expect(notices[0]?.id.endsWith(':n')).toBe(true);
    expect(ofType(items, 'user')).toHaveLength(4);
    expect(items.some((i) => 'text' in i && i.text.includes('Synthetic summary'))).toBe(false);
  });

  it('command → user item kind command, stdout as an info notice', async () => {
    const { chain } = await loadStandard(homes(), 'command');
    const items = entriesToTimeline(chain);
    const users = ofType(items, 'user');
    expect(users[1]).toMatchObject({ kind: 'command', text: '/help' });
    expect(ofType(items, 'notice').some((n) => n.text === 'Available commands: synthetic')).toBe(true);
  });

  it('interrupted → interrupt notice and the cut-off tool is not left running', async () => {
    const { chain } = await loadStandard(homes(), 'interrupted');
    const items = entriesToTimeline(chain);
    expect(ofType(items, 'notice').map((n) => n.text)).toContain('Interrupted');
    const bash = ofType(items, 'tool').find((t) => t.name === 'Bash');
    expect(bash?.status).toBe('error');
  });

  it('apiError → error notice', async () => {
    const { chain } = await loadStandard(homes(), 'apiError');
    const notice = ofType(entriesToTimeline(chain), 'notice').at(-1);
    expect(notice).toMatchObject({ level: 'error' });
    expect(notice?.text).toContain('rate_limit');
  });

  it('trailing unanswered call in the last station stays running', async () => {
    const { chain } = await loadStandard(homes(), 'asking');
    const tool = ofType(entriesToTimeline(chain), 'tool').at(-1);
    expect(tool).toMatchObject({ name: 'AskUserQuestion', status: 'running' });
    expect(tool?.result).toBeUndefined();
  });

  it('timeline caps tool results and strips control characters', () => {
    const big = `\u0007${'a'.repeat(50_000)}`;
    const { chain } = fromBuilder(transcript().human('go').tool('Bash', { command: 'cat big' }, big));
    const tool = ofType(entriesToTimeline(chain), 'tool')[0];
    expect(tool?.result?.length).toBe(RESULT_CAP);
    expect(RESULT_CAP).toBe(4000);
    expect(tool?.resultTruncated).toBe(true);
    expect(tool?.result).not.toContain('\u0007');
    const small = ofType(entriesToTimeline(fromBuilder(transcript().human('go').tool('Bash', { command: 'x' }, 'ok\u0000!')).chain), 'tool')[0];
    expect(small?.result).toBe('ok!');
    expect(small?.resultTruncated).toBeUndefined();
  });

  it('error results → status error', () => {
    const { chain } = fromBuilder(transcript().human('go').tool('Bash', { command: 'false' }, 'exit 1', { error: true }));
    expect(ofType(entriesToTimeline(chain), 'tool')[0]).toMatchObject({ status: 'error', result: 'exit 1' });
  });

  it('ids: two text entries sharing a message.id → :t0, :t1; thinking → :h0', () => {
    const b = transcript().human('go');
    b.sameMessage((m) => m.think('pondering').say('first part').tool('Read', { file_path: 'a' }, 'x').say('second part'));
    const items = entriesToTimeline(fromBuilder(b).chain);
    const texts = ofType(items, 'assistant_text');
    expect(texts.map((t) => t.id)).toEqual(['msg_000001:t0', 'msg_000001:t1']);
    expect(texts.map((t) => t.text)).toEqual(['first part', 'second part']);
    expect(ofType(items, 'thinking')[0]).toMatchObject({ id: 'msg_000001:h0', text: 'pondering' });
  });

  it('a [canvas] prompt → user kind canvas; parent_tool_use_id → parentToolId', () => {
    const b = transcript().human('[canvas] Explain node A').tool('Read', { file_path: 'a' });
    const { chain } = fromBuilder(b);
    const withParent = chain.map((e) => (e.type === 'assistant' ? { ...e, parent_tool_use_id: 'toolu_parent' } : e));
    const items = entriesToTimeline(withParent);
    expect(ofType(items, 'user')[0]?.kind).toBe('canvas');
    expect(ofType(items, 'tool')[0]?.parentToolId).toBe('toolu_parent');
  });

  it('array tool_result content joins text blocks; entries before any station are dropped', () => {
    const chain = [
      { type: 'assistant', uuid: 'pre', timestamp: '2026-11-01T09:00:00.000Z', message: { id: 'm0', content: [{ type: 'text', text: 'stray' }] } },
      { type: 'user', uuid: 'u1', timestamp: '2026-11-01T10:00:00.000Z', origin: { kind: 'human' }, message: { content: 'go' } },
      { type: 'assistant', uuid: 'a1', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'x' } }] } },
      { type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: 'line' }, { type: 'image' }] }] } },
    ];
    const items = entriesToTimeline(chain);
    expect(items.map((i) => i.id)).toEqual(['u1', 'tu1']);
    expect(ofType(items, 'tool')[0]).toMatchObject({ result: 'line\n[image]', status: 'ok' });
    expect(items[1]?.at).toBe(Date.parse('2026-11-01T10:00:00.000Z'));
  });
});

describe('toolSummary', () => {
  it.each([
    ['Bash', { command: 'npm test\nnpm run lint' }, 'npm test'],
    ['Read', { file_path: 'src/app.ts' }, 'src/app.ts'],
    ['Grep', { pattern: 'handler' }, 'handler'],
    ['Glob', { pattern: '**/*.ts' }, '**/*.ts'],
    ['Agent', { description: 'Investigate', prompt: 'p' }, 'Investigate'],
    ['Task', { description: 'Explore' }, 'Explore'],
    ['mcp__atrium__create_visual', { title: 'Data flow', kind: 'diagram' }, 'canvas: Data flow'],
    ['WebFetch', { url: 'https://example.com' }, 'WebFetch'],
    ['Bash', null, 'Bash'],
    ['Read', { file_path: 42 }, 'Read'],
  ])('%s → %s', (name, input, expected) => {
    expect(toolSummary(name, input)).toBe(expected);
  });

  it('caps a long Bash first line at 80', () => {
    const s = toolSummary('Bash', { command: `echo ${'a '.repeat(100)}` });
    expect(s.length).toBeLessThanOrEqual(80);
  });

  it('long paths keep a relative-looking tail ≤ 60', () => {
    const path = `/Users/someone/projects/${'deep/'.repeat(12)}server/brief/timeline.ts`;
    const s = toolSummary('Edit', { file_path: path });
    expect(s.length).toBeLessThanOrEqual(60);
    expect(s.startsWith('…/')).toBe(true);
    expect(s.endsWith('server/brief/timeline.ts')).toBe(true);
    const one = toolSummary('Write', { file_path: `/${'x'.repeat(100)}.ts` });
    expect(one.length).toBeLessThanOrEqual(60);
    expect(one.endsWith('.ts')).toBe(true);
  });

  it('strips control characters from summaries', () => {
    expect(toolSummary('Bash', { command: 'ls\u0007 -la' })).toBe('ls -la');
  });
});

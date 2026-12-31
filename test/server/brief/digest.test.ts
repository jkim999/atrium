import { describe, expect, it } from 'vitest';
import { buildBrief, type BriefInput } from '../../../server/brief/digest';
import { BriefSchema, type Summary } from '../../../shared/schema';
import { transcript } from '../../fixtures/builder';
import { STANDARD_IDS, type StandardName } from '../../fixtures/homes';
import { fromBuilder, loadStandard, useStandardHome, type Loaded } from './helpers';

const homes = useStandardHome();

function input(loaded: Loaded, over: Partial<BriefInput> = {}): BriefInput {
  return {
    sessionId: STANDARD_IDS.plain, chain: loaded.chain, unreadable: loaded.unreadable,
    seenUuid: null, live: null, pending: null, summary: null, originAtrium: false, ...over,
  };
}

async function brief(name: StandardName, over: Partial<BriefInput> = {}) {
  const loaded = await loadStandard(homes(), name);
  return buildBrief(input(loaded, { sessionId: STANDARD_IDS[name], ...over }));
}

describe('buildBrief on standard sessions', () => {
  it('plain → 3 done prompt stations with fixture activity and files', async () => {
    const b = await brief('plain');
    expect(BriefSchema.parse(b)).toBeTruthy();
    expect(b.stations.map((s) => [s.kind, s.outcome, s.index])).toEqual([
      ['prompt', 'done', 0], ['prompt', 'done', 1], ['prompt', 'done', 2],
    ]);
    const [s0, s1, s2] = b.stations;
    expect(s0?.activity).toEqual({ edits: 2, reads: 0, commands: 1, searches: 0, agents: 0, errors: 0 });
    expect(s0?.toolCalls).toBe(3);
    expect(s0?.files).toEqual(['src/app.ts']);
    expect(s1?.activity).toMatchObject({ reads: 2, searches: 1, edits: 0 });
    expect(s2?.files).toEqual(['src/util.ts']);
    expect(b.files).toEqual([
      { path: 'src/app.ts', edits: 2, lastStation: 0 },
      { path: 'src/util.ts', edits: 1, lastStation: 2 },
    ]);
    expect(s0?.replyExcerpt).toBe('Renamed and tests pass.');
    expect(s0?.label).toBe('Rename the handler in the app module and run the tests');
    expect(b.goal).toBe('Rename the handler in the app module and run the tests');
    expect(s0?.endedAt).toBeGreaterThan(s0?.at ?? Infinity);
    expect(b.tasks).toEqual([]);
    expect(b.recap).toBeNull();
    expect(b.unreadableLines).toBe(0);
  });

  it('interrupted → last outcome interrupted, 2 stations', async () => {
    const b = await brief('interrupted');
    expect(b.stations).toHaveLength(2);
    expect(b.stations[1]?.outcome).toBe('interrupted');
  });

  it('command → station of kind command with prompt /help', async () => {
    const b = await brief('command');
    expect(b.stations).toHaveLength(3);
    expect(b.stations[1]).toMatchObject({ kind: 'command', prompt: '/help' });
  });

  it('compacted → 4 stations', async () => {
    const b = await brief('compacted');
    expect(b.stations).toHaveLength(4);
    expect(b.files.map((f) => f.path)).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('apiError → last outcome error', async () => {
    const b = await brief('apiError');
    expect(b.stations[1]?.outcome).toBe('error');
    expect(b.stations[0]?.outcome).toBe('done');
  });

  it('asking → waiting with a derived question', async () => {
    const b = await brief('asking');
    expect(b.stations[0]?.outcome).toBe('waiting');
    expect(b.pending).toEqual({ kind: 'question', text: 'Which database should it use?' });
  });

  it('recap → newest away summary kept', async () => {
    const b = await brief('recap');
    expect(b.recap?.text).toBe('While you were away the outline was drafted and section one expanded.');
    expect(typeof b.recap?.at).toBe('number');
  });

  it('goal → a pasted markdown prompt loses its heading and bold marks', () => {
    const b = transcript();
    b.human('# Project Brief\n\n## 0. What it is\nA board where the **same scene** is edited by two. Issue #12 stays.').say('ok');
    expect(buildBrief(input(fromBuilder(b))).goal).toBe('Project Brief 0. What it is A board where the same scene is edited by two. Issue #12 stays.');
  });

  it('recap → Claude Code\'s settings hint is not part of the recap', () => {
    const b = transcript();
    b.human('go').say('done').awaySummary('The plan is ready. Next: approve it. (disable recaps in /config)');
    expect(buildBrief(input(fromBuilder(b))).recap?.text).toBe('The plan is ready. Next: approve it.');
  });

  it('files edited by a subagent count for the station whose Agent call started it', () => {
    const b = transcript();
    b.human('build it').tool('Agent', { prompt: 'do the work' }, 'ok').tool('Edit', { file_path: 'own.ts' }, 'ok').say('done');
    b.human('next').say('ok');
    const loaded = fromBuilder(b);
    const agentCall = loaded.chain
      .flatMap((e) => ((e.message as { content?: unknown })?.content as Array<{ type: string; name?: string; id?: string }> | undefined) ?? [])
      .find((blk) => blk.type === 'tool_use' && blk.name === 'Agent');
    const agentEdits = new Map([[agentCall?.id ?? '', ['sub/a.ts', 'sub/b.ts', 'sub/a.ts']]]);
    const out = buildBrief(input(loaded, { agentEdits }));
    expect(out.stations[0]?.files).toEqual(['sub/a.ts', 'sub/b.ts', 'own.ts']);
    expect(out.stations[1]?.files).toEqual([]);
    expect(out.files).toEqual([
      { path: 'sub/a.ts', edits: 2, lastStation: 0 },
      { path: 'sub/b.ts', edits: 1, lastStation: 0 },
      { path: 'own.ts', edits: 1, lastStation: 0 },
    ]);
  });

  it('sidechain → tasks from the latest TodoWrite and agents counted', async () => {
    const b = await brief('sidechain');
    expect(b.tasks).toEqual([
      { text: 'Write tests', status: 'completed' },
      { text: 'Implement', status: 'in_progress' },
      { text: 'Review', status: 'pending' },
    ]);
    expect(b.stations[0]?.activity.agents).toBe(1);
    expect(b.stations[0]?.activity.reads).toBe(0);
  });

  it('truncated → unreadable passes through, stations from what was read', async () => {
    const b = await brief('truncated', { unreadable: 2 });
    expect(b.unreadableLines).toBe(2);
    expect(b.stations).toHaveLength(2);
  });
});

describe('seen state', () => {
  it('implicit seen: terminal session with no mark → all seen, delta null', async () => {
    const b = await brief('plain', { seenUuid: null, originAtrium: false });
    expect(b.stations.every((s) => s.seen)).toBe(true);
    expect(b.delta).toBeNull();
  });

  it('Atrium-origin with no mark → everything unseen', async () => {
    const b = await brief('plain', { seenUuid: null, originAtrium: true });
    expect(b.delta).toEqual({ fromStation: 0, stations: 3, files: ['src/app.ts', 'src/util.ts'], errors: 0 });
    expect(b.stations.every((s) => !s.seen)).toBe(true);
  });

  it('seen mark on station 1 → only station 2 unseen', async () => {
    const loaded = await loadStandard(homes(), 'plain');
    const s1 = buildBrief(input(loaded, { originAtrium: true })).stations[1]?.uuid ?? null;
    const b = buildBrief(input(loaded, { originAtrium: true, seenUuid: s1 }));
    expect(b.stations.map((s) => s.seen)).toEqual([true, true, false]);
    expect(b.delta).toEqual({ fromStation: 2, stations: 1, files: ['src/util.ts'], errors: 0 });
  });

  it('terminal session: implicit seen is the later of mark and last prompt', () => {
    const b = transcript().human('one').say('a').human('two').say('b');
    const loaded = fromBuilder(b);
    const out = buildBrief(input(loaded, { seenUuid: b.uuids[0] ?? null, originAtrium: false }));
    expect(out.stations.every((s) => s.seen)).toBe(true);
  });

  describe('a terminal turn that finished after the owner last looked', () => {
    const START = '2026-11-01T10:00:00.000Z';
    const T0 = Date.parse(START);
    // human at T0, reply at T0+10s; human at T0+20s, reply at T0+30s.
    const twoTurns = () => transcript({ start: START }).human('one').say('a').human('two').say('b');

    it('is unseen when it ended after Atrium started keeping watch', () => {
      const out = buildBrief(input(fromBuilder(twoTurns()), { newsSince: T0 + 25_000 }));
      expect(out.stations.map((s) => s.seen)).toEqual([true, false]);
      expect(out.delta).toMatchObject({ fromStation: 1, stations: 1 });
    });

    it('is seen when it ended before Atrium started keeping watch', () => {
      const out = buildBrief(input(fromBuilder(twoTurns()), { newsSince: T0 + 60_000 }));
      expect(out.stations.every((s) => s.seen)).toBe(true);
      expect(out.delta).toBeNull();
    });

    it('is seen once a mark on it was made after it ended, and unseen when the mark came before', () => {
      const b = twoTurns();
      const base = { newsSince: T0, seenUuid: b.uuids[1] ?? null };
      expect(buildBrief(input(fromBuilder(b), { ...base, seenAt: T0 + 40_000 })).stations.map((s) => s.seen)).toEqual([true, true]);
      expect(buildBrief(input(fromBuilder(b), { ...base, seenAt: T0 + 25_000 })).stations.map((s) => s.seen)).toEqual([true, false]);
    });

    it('a mark on an earlier turn does not cover a later one', () => {
      const b = twoTurns();
      const out = buildBrief(input(fromBuilder(b), { newsSince: T0, seenUuid: b.uuids[0] ?? null, seenAt: T0 + 90_000 }));
      expect(out.stations.map((s) => s.seen)).toEqual([true, false]);
    });

    it('a recap written later is not new work', () => {
      const b = twoTurns().awaySummary('While you were away nothing happened.');
      const out = buildBrief(input(fromBuilder(b), { newsSince: T0, seenUuid: b.uuids[1] ?? null, seenAt: T0 + 35_000 }));
      expect(out.stations.every((s) => s.seen)).toBe(true);
    });

    it('a turn still running, or one the owner interrupted, is not news', () => {
      const running = buildBrief(input(fromBuilder(twoTurns()), { newsSince: T0, live: { busy: true } }));
      expect(running.stations.every((s) => s.seen)).toBe(true);
      const stopped = buildBrief(input(fromBuilder(twoTurns().interrupt()), { newsSince: T0 }));
      expect(stopped.stations.every((s) => s.seen)).toBe(true);
    });

    it('without a watch start nothing changes (batch runs)', () => {
      expect(buildBrief(input(fromBuilder(twoTurns()))).stations.every((s) => s.seen)).toBe(true);
    });

    it('marked unseen by the owner: the last finished turn reads as unseen whenever it ended', () => {
      const out = buildBrief(input(fromBuilder(twoTurns()), { newsSince: T0 + 60_000, markedUnseen: true }));
      expect(out.stations.map((s) => s.seen)).toEqual([true, false]);
    });
  });

  it('Atrium-run: a turn that finished after the mark on it was made is unseen again', () => {
    const START = '2026-11-01T10:00:00.000Z';
    const b = transcript({ start: START }).human('one').say('a');
    const base = { originAtrium: true, seenUuid: b.uuids[0] ?? null };
    const T0 = Date.parse(START);
    expect(buildBrief(input(fromBuilder(b), { ...base, seenAt: T0 + 5_000 })).stations.map((s) => s.seen)).toEqual([false]);
    expect(buildBrief(input(fromBuilder(b), { ...base, seenAt: T0 + 15_000 })).stations.map((s) => s.seen)).toEqual([true]);
    expect(buildBrief(input(fromBuilder(b), base)).stations.map((s) => s.seen)).toEqual([true]);
  });

  it('delta errors count tool errors and error outcomes', () => {
    const b = transcript().human('go').tool('Bash', { command: 'false' }, 'exit 1', { error: true }).apiError('overloaded');
    const out = buildBrief(input(fromBuilder(b), { originAtrium: true }));
    expect(out.stations[0]?.activity.errors).toBe(1);
    expect(out.delta?.errors).toBe(2);
  });

  it('unknown seenUuid without entries → nothing seen, no throw', async () => {
    const b = await brief('plain', { originAtrium: true, seenUuid: 'ffffffff-0000-4000-8000-000000000000' });
    expect(b.delta?.stations).toBe(3);
  });

  it('seenUuid rewound away → seen through the station before the rewind point', () => {
    const b = transcript();
    b.human('First prompt').say('First reply.');
    b.human('Second prompt').say('Second reply.').attachment();
    b.human('Abandoned prompt').say('Abandoned reply.');
    const abandoned = b.uuids[2] ?? null;
    b.rewindTo(2).human('Replacement prompt').say('New reply.');
    const loaded = fromBuilder(b);
    const base = input(loaded, { originAtrium: true, seenUuid: abandoned });
    const prompts = buildBrief(base).stations.map((s) => s.prompt);
    expect(prompts).toEqual(['First prompt', 'Second prompt', 'Replacement prompt']);
    const withEntries = buildBrief({ ...base, entries: loaded.entries });
    expect(withEntries.stations.map((s) => s.seen)).toEqual([true, true, false]);
    expect(withEntries.delta?.fromStation).toBe(2);
    const without = buildBrief(base);
    expect(without.delta?.stations).toBe(3);
  });

  it('standard rewound session: mark on the abandoned prompt → first station seen', async () => {
    const loaded = await loadStandard(homes(), 'rewound');
    const abandoned = loaded.entries.filter((e) => e.type === 'user')
      .find((e) => JSON.stringify(e.message).includes('abandoned'))?.uuid ?? null;
    expect(abandoned).not.toBeNull();
    const b = buildBrief(input(loaded, { originAtrium: true, seenUuid: abandoned, entries: loaded.entries }));
    expect(b.stations.map((s) => [s.prompt, s.seen])).toEqual([['First prompt', true], ['Replacement prompt', false]]);
    expect(b.delta).toMatchObject({ fromStation: 1, stations: 1 });
  });

  it('a mark on a non-station entry counts its station as seen', async () => {
    const loaded = await loadStandard(homes(), 'plain');
    const reply = loaded.chain.filter((e) => e.type === 'assistant')[0]?.uuid ?? null;
    const b = buildBrief(input(loaded, { originAtrium: true, seenUuid: reply }));
    expect(b.stations.map((s) => s.seen)).toEqual([true, false, false]);
  });
});

describe('live, labels, excerpts', () => {
  it('live+busy → last station running without endedAt', async () => {
    const b = await brief('plain', { live: { busy: true } });
    expect(b.stations[2]?.outcome).toBe('running');
    expect(b.stations[2]?.endedAt).toBeUndefined();
    expect(b.stations[1]?.outcome).toBe('done');
  });

  it('pending request → last station waiting', async () => {
    const b = await brief('plain', { live: { busy: true }, pending: { kind: 'permission', text: 'rm -rf build' } });
    expect(b.stations[2]?.outcome).toBe('waiting');
    expect(b.pending?.kind).toBe('permission');
  });

  it('summary labels win; summary passes through', async () => {
    const loaded = await loadStandard(homes(), 'plain');
    const first = buildBrief(input(loaded)).stations[0]?.uuid as string;
    const summary: Summary = {
      headline: 'h', standing: 's', next: 'n', decisions: [], openQuestions: [],
      stationLabels: { [first]: 'Renamed handler' }, generatedAt: 1, coversThroughUuid: first, model: 'm',
    };
    const b = buildBrief(input(loaded, { summary }));
    expect(b.stations[0]?.label).toBe('Renamed handler');
    expect(b.summary).toBe(summary);
  });

  it('long prompts truncate on words; excerpts collapse whitespace and cap at 600', () => {
    const long = `${'word '.repeat(100)}end`;
    const b = transcript().human(`  ${long}\n\n`).say(`para one\n\n\tpara two ${'x '.repeat(400)}`);
    const out = buildBrief(input(fromBuilder(b)));
    const s = out.stations[0];
    expect(s?.label.length).toBeLessThanOrEqual(60);
    expect(s?.label.endsWith('…')).toBe(true);
    expect(s?.replyExcerpt.startsWith('para one para two')).toBe(true);
    expect(s?.replyExcerpt.length).toBeLessThanOrEqual(600);
    expect(out.goal.length).toBeLessThanOrEqual(400);
  });

  it('a long reply ending in a question keeps the question in the excerpt', () => {
    const b = transcript().human('go').say(`${'Context sentence here. '.repeat(60)}Shall I continue with the migration?`);
    const s = buildBrief(input(fromBuilder(b))).stations[0];
    expect(s?.replyExcerpt.length).toBeLessThanOrEqual(600);
    expect(s?.replyExcerpt.endsWith('Shall I continue with the migration?')).toBe(true);
  });

  it('NotebookEdit and Write count as edits via notebook_path/file_path', () => {
    const b = transcript().human('go')
      .tool('NotebookEdit', { notebook_path: 'nb.ipynb', new_source: 'x' }, 'ok')
      .tool('Write', { file_path: 'out.txt', content: 'x' }, 'ok')
      .tool('WebFetch', { url: 'https://example.com' }, 'ok');
    const s = buildBrief(input(fromBuilder(b))).stations[0];
    expect(s?.files).toEqual(['nb.ipynb', 'out.txt']);
    expect(s?.activity).toMatchObject({ edits: 2, searches: 1 });
  });

  it('strips ANSI sequences from prompts, labels, goal, excerpts, recap and tasks', () => {
    const E = '\u001b';
    const b = transcript().human(`${E}[1mFix${E}[22m the bug`).say(`${E}[2mFixed${E}[0m it.`)
      .tool('TodoWrite', { todos: [{ content: `${E}[1mShip${E}[0m`, status: 'pending' }] }, 'ok')
      .awaySummary(`${E}[2mRecap${E}[22m here`);
    const out = buildBrief(input(fromBuilder(b)));
    expect(out.stations[0]).toMatchObject({ label: 'Fix the bug', replyExcerpt: 'Fixed it.' });
    expect(out.goal).toBe('Fix the bug');
    expect(out.recap?.text).toBe('Recap here');
    expect(out.tasks[0]?.text).toBe('Ship');
  });

  it('repeated API errors still end the station as error', () => {
    const b = transcript().human('go').apiError('usage_limit').apiError('usage_limit');
    expect(buildBrief(input(fromBuilder(b))).stations[0]?.outcome).toBe('error');
  });

  it('a chain with no stations yields an empty brief', () => {
    const out = buildBrief(input({ entries: [], chain: [], unreadable: 0 }));
    expect(out.stations).toEqual([]);
    expect(out.goal).toBe('');
    expect(out.delta).toBeNull();
  });
});

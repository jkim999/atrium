import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionIndex, type ChangedEvent, type HubView } from '../../../server/index/session-index';
import { AtriumState } from '../../../server/store/state';
import { transcript } from '../../fixtures/builder';
import { STANDARD_IDS, makeHomes, standardHome, writeRegistryEntry, type Homes } from '../../fixtures/homes';

const ID_A = 'abcdef01-0000-4000-8000-000000000001';
const ID_B = 'abcdef01-0000-4000-8000-000000000002';

let homes: Homes;
let state: AtriumState;
let index: SessionIndex;

beforeEach(async () => {
  homes = makeHomes();
  vi.stubEnv('ATRIUM_CLAUDE_HOME', homes.claudeHome);
  vi.stubEnv('ATRIUM_HOME', homes.atriumHome);
  mkdirSync(join(homes.claudeHome, 'sessions'), { recursive: true });
  mkdirSync(join(homes.claudeHome, 'projects'), { recursive: true });
  state = new AtriumState(homes.atriumHome);
  await state.load();
  index = new SessionIndex({ claudeHome: homes.claudeHome }, state, { registryPollMs: 500 });
});
afterEach(async () => {
  await index.stop();
  vi.unstubAllEnvs();
  homes.cleanup();
});

async function until<T>(probe: () => T | undefined | false, ms = 2000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = probe();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('condition not met within 2s');
    await new Promise((r) => setTimeout(r, 25));
  }
}

function collect(): { events: ChangedEvent[] } {
  const events: ChangedEvent[] = [];
  index.on('changed', (e: ChangedEvent) => events.push(e));
  return { events };
}

const hub = (over: Partial<HubView>): HubView => ({
  has: () => false, busy: () => false, pending: () => null, ownsPid: () => false, failed: () => null, ...over,
});

describe('initial scan', () => {
  it('starts and stops cleanly when the Claude directories do not exist', async () => {
    rmSync(join(homes.claudeHome, 'projects'), { recursive: true });
    rmSync(join(homes.claudeHome, 'sessions'), { recursive: true });
    await index.start();
    expect(index.list({ programmatic: true, archived: true })).toEqual([]);
  });

  it('indexes the standard sessions, skipping programmatic ones by default', async () => {
    standardHome(homes.claudeHome);
    await index.start();
    const ids = index.list({ programmatic: false, archived: false }).map((e) => e.id);
    expect(ids).toContain(STANDARD_IDS.plain);
    expect(ids).not.toContain(STANDARD_IDS.programmatic);
    expect(index.list({ programmatic: true, archived: false }).map((e) => e.id)).toContain(STANDARD_IDS.programmatic);
    expect(index.get(STANDARD_IDS.plain)).toMatchObject({
      title: 'Tidy the app module', project: 'alpha', cwd: '/work/alpha', branch: 'main', origin: 'terminal', live: 'none',
    });
  });

  it('orders needs_you before working before quiet', async () => {
    standardHome(homes.claudeHome);
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: STANDARD_IDS.plain, status: 'busy' });
    await index.start();
    const entries = index.list({ programmatic: false, archived: false });
    const order = ['needs_you', 'failed', 'working', 'ready', 'quiet'];
    const ranks = entries.map((e) => order.indexOf(e.attention));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(index.get(STANDARD_IDS.asking)?.attention).toBe('needs_you');
    expect(index.get(STANDARD_IDS.plain)).toMatchObject({ attention: 'working', live: 'external', externalPid: process.pid });
    expect(index.get(STANDARD_IDS.command)?.attention).toBe('quiet');
    expect(entries.findIndex((e) => e.attention === 'needs_you')).toBeLessThan(entries.findIndex((e) => e.attention === 'working'));
    expect(entries.findIndex((e) => e.attention === 'working')).toBeLessThan(entries.findIndex((e) => e.attention === 'quiet'));
  });

  it('skips files that are not sessions: no stations, odd names, subagent files', async () => {
    const dir = join(homes.claudeHome, 'projects', 'slug');
    mkdirSync(join(dir, ID_A, 'subagents'), { recursive: true });
    writeFileSync(join(dir, `${ID_A}.jsonl`), transcript().aiTitle('only a title').lines(ID_A).join('\n') + '\n');
    writeFileSync(join(dir, 'agent-abc.jsonl'), transcript().human('hi').say('yo').lines('agent-abc').join('\n') + '\n');
    transcript().human('sub').say('x').write(homes.claudeHome, 'agent-sub');
    writeFileSync(join(dir, ID_A, 'subagents', 'agent-1.jsonl'), transcript().human('hi').lines('x').join('\n') + '\n');
    await index.start();
    expect(index.list({ programmatic: true, archived: true })).toEqual([]);
  });

  it('resolves start() after 50 files and finishes the rest in the background', async () => {
    for (let i = 0; i < 55; i += 1) {
      const id = `abcdef01-0000-4000-8000-${String(i).padStart(12, '0')}`;
      transcript().human(`task ${i}`).say('ok').write(homes.claudeHome, id);
    }
    const { events } = collect();
    await index.start();
    expect(index.list({ programmatic: true, archived: true }).length).toBeGreaterThanOrEqual(50);
    await index.whenScanned();
    expect(index.list({ programmatic: true, archived: true })).toHaveLength(55);
    await until(() => events.reduce((n, e) => n + e.entries.length, 0) >= 55);
  });

  it('uses the decoded project directory name when cwd is unknown', async () => {
    const dir = join(homes.claudeHome, 'projects', '-work-nocwd');
    mkdirSync(dir, { recursive: true });
    const line = JSON.stringify({
      type: 'user', uuid: '00000000-0000-4000-8000-000000000001', parentUuid: null, isSidechain: false,
      timestamp: '2026-11-01T10:00:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: 'hello there' },
    });
    writeFileSync(join(dir, `${ID_A}.jsonl`), `${line}\n`);
    await index.start();
    expect(index.get(ID_A)).toMatchObject({ cwd: '/work/nocwd', project: 'nocwd' });
  });
});

describe('branch', () => {
  it('omits the branch when the transcript records HEAD (not a git repo)', async () => {
    transcript({ branch: 'HEAD' }).human('one').say('a').write(homes.claudeHome, ID_A);
    transcript({ branch: 'main' }).human('one').say('a').write(homes.claudeHome, ID_B);
    await index.start();
    expect(index.get(ID_A)?.branch).toBeUndefined();
    expect(index.get(ID_B)?.branch).toBe('main');
  });
});

describe('origin and state', () => {
  it('an Atrium-started sdk-ts session has origin atrium and is listed', async () => {
    transcript({ entrypoint: 'sdk-ts' }).human('do it').say('done').write(homes.claudeHome, ID_A);
    await index.start();
    expect(index.list({ programmatic: false, archived: false })).toEqual([]);
    expect(index.get(ID_A)?.origin).toBe('programmatic');
    await state.addAtriumSession(ID_A);
    await index.refresh(ID_A);
    expect(index.get(ID_A)?.origin).toBe('atrium');
    expect(index.list({ programmatic: false, archived: false }).map((e) => e.id)).toEqual([ID_A]);
  });

  it('markSeen then get shows unseenStations 0; markSeen null makes an Atrium session unseen again', async () => {
    transcript().human('one').say('a').human('two').say('b').write(homes.claudeHome, ID_A);
    await state.addAtriumSession(ID_A);
    await index.start();
    expect(index.get(ID_A)?.unseenStations).toBe(2);
    const last = index.get(ID_A)?.tail.at(-1)?.uuid ?? '';
    await state.markSeen(ID_A, last);
    await index.refresh(ID_A);
    expect(index.get(ID_A)?.unseenStations).toBe(0);
    await state.markSeen(ID_A, null);
    await index.refresh(ID_A);
    expect(index.get(ID_A)?.unseenStations).toBe(2);
  });

  it('a terminal session that finished before Atrium kept watch is seen; marking it unseen brings its last turn back', async () => {
    transcript().human('one').say('a').human('two').say('b').write(homes.claudeHome, ID_A);
    await index.start();
    expect(index.get(ID_A)).toMatchObject({ unseenStations: 0, attention: 'quiet' });
    await state.markSeen(ID_A, null);
    await index.refresh(ID_A);
    expect(index.get(ID_A)).toMatchObject({ unseenStations: 1, attention: 'ready' });
    await state.markSeen(ID_A, index.get(ID_A)?.tail.at(-1)?.uuid ?? '');
    await index.refresh(ID_A);
    // Looked at, but still on the list: only the owner puts it back in Quiet.
    expect(index.get(ID_A)).toMatchObject({ unseenStations: 0, attention: 'ready' });
  });

  it('a terminal turn that finishes while Atrium is watching stays ready for the owner after they look', async () => {
    const soon = new Date(Date.now() + 60_000).toISOString();
    transcript({ start: soon }).human('one').say('Built the thing.').write(homes.claudeHome, ID_A);
    await index.start();
    expect(index.get(ID_A)).toMatchObject({ unseenStations: 1, attention: 'ready', standing: 'Finished — Built the thing.' });
    await state.markSeen(ID_A, index.get(ID_A)?.tail.at(-1)?.uuid ?? '', Date.now() + 120_000);
    await index.refresh(ID_A);
    expect(index.get(ID_A)).toMatchObject({ unseenStations: 0, attention: 'ready' });
  });

  it('an idle session open in a terminal stays on the list when its terminal closes, and after a restart', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: ID_A, status: 'idle' });
    await index.start();
    expect(index.get(ID_A)).toMatchObject({ live: 'external', attention: 'ready' });
    rmSync(join(homes.claudeHome, 'sessions'), { recursive: true });
    mkdirSync(join(homes.claudeHome, 'sessions'));
    await until(() => index.get(ID_A)?.live === 'none');
    expect(index.get(ID_A)?.attention).toBe('ready');
    const later = new AtriumState(homes.atriumHome);
    await later.load();
    expect(later.isKept(ID_A)).toBe(true);
  });

  it('a session whose transcript briefly reads as empty stays listed', async () => {
    const path = transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    writeFileSync(path, '');
    await index.refresh(ID_A);
    expect(index.get(ID_A)?.title).toBe('one');
  });

  it('a batch run that finishes while Atrium is watching is not news', async () => {
    const soon = new Date(Date.now() + 60_000).toISOString();
    transcript({ start: soon, entrypoint: 'sdk-cli' }).sdkPrompt('one').say('done').write(homes.claudeHome, ID_A);
    await index.start();
    expect(index.get(ID_A)).toMatchObject({ origin: 'programmatic', unseenStations: 0, attention: 'quiet' });
  });

  it('reflects pin and archive, and hides archived unless asked', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    await state.setPinned(ID_A, true);
    await state.setArchived(ID_A, true);
    await index.refresh(ID_A);
    expect(index.get(ID_A)).toMatchObject({ pinned: true, archived: true });
    expect(index.list({ programmatic: false, archived: false })).toEqual([]);
    expect(index.list({ programmatic: false, archived: true })).toHaveLength(1);
  });

  it('picks up a state change on its own via the state event', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    await state.setPinned(ID_A, true);
    await until(() => index.get(ID_A)?.pinned);
  });
});

describe('live ownership', () => {
  it('atrium when the hub holds it, with alsoOpenPid for a foreign registry process', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: ID_A });
    index.setHubView(hub({ has: (id) => id === ID_A, busy: () => true }));
    await index.start();
    expect(index.get(ID_A)).toMatchObject({ live: 'atrium', alsoOpenPid: process.pid, attention: 'working' });
    expect(index.get(ID_A)?.externalPid).toBeUndefined();
    expect(index.get(ID_A)?.running).toBeDefined();
  });

  it('ignores a registry process the hub owns', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: ID_A });
    index.setHubView(hub({ has: () => true, ownsPid: (p) => p === process.pid }));
    await index.start();
    expect(index.get(ID_A)?.alsoOpenPid).toBeUndefined();
  });

  it('shows hub pending as needs_you for an Atrium session and updates on touch', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await state.addAtriumSession(ID_A);
    let pending: { kind: 'permission'; text: string } | null = null;
    index.setHubView(hub({ has: () => true, busy: () => true, pending: () => pending }));
    await index.start();
    expect(index.get(ID_A)?.attention).toBe('working');
    pending = { kind: 'permission', text: 'Wants to run `ls`' };
    await index.touch(ID_A);
    expect(index.get(ID_A)?.attention).toBe('needs_you');
  });

  it('follows the registry directory: a new live process flips live to external', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    expect(index.get(ID_A)?.live).toBe('none');
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: ID_A });
    await until(() => index.get(ID_A)?.live === 'external');
    rmSync(join(homes.claudeHome, 'sessions', `${process.pid}.json`));
    await until(() => index.get(ID_A)?.live === 'none');
  });
});

describe('watching', () => {
  it('fires changed with a larger stationCount after appending a human turn', async () => {
    const b = transcript().human('one').say('a');
    const path = b.write(homes.claudeHome, ID_A);
    await index.start();
    const before = index.get(ID_A)?.stationCount ?? 0;
    const { events } = collect();
    const had = b.lines(ID_A).length;
    b.human('two').say('b');
    appendFileSync(path, b.lines(ID_A).slice(had).join('\n') + '\n');
    const hit = await until(() => events.flatMap((e) => e.entries).find((e) => e.id === ID_A && e.stationCount > before));
    expect(hit.stationCount).toBe(before + 1);
  });

  it('picks up a brand new session file', async () => {
    await index.start();
    const { events } = collect();
    transcript().human('fresh').say('hi').write(homes.claudeHome, ID_B);
    await until(() => events.flatMap((e) => e.entries).find((e) => e.id === ID_B));
    expect(index.get(ID_B)?.title).toBe('fresh');
  });

  it('emits the id in removed when a transcript is deleted', async () => {
    const path = transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    const { events } = collect();
    rmSync(path);
    await until(() => events.some((e) => e.removed.includes(ID_A)));
    expect(index.get(ID_A)).toBeNull();
  });

  it('does not report removal for a file that never became a session', async () => {
    const dir = join(homes.claudeHome, 'projects', 'slug');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${ID_A}.jsonl`);
    writeFileSync(path, transcript().aiTitle('t').lines(ID_A).join('\n') + '\n');
    await index.start();
    const { events } = collect();
    rmSync(path);
    await new Promise((r) => setTimeout(r, 500));
    expect(events.flatMap((e) => e.removed)).toEqual([]);
  });

  it('does not recompute or emit when nothing changed', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    await new Promise((r) => setImmediate(r));
    const { events } = collect();
    await index.touch(ID_A);
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual([]);
  });

  it('emits brief only for watched sessions', async () => {
    const b = transcript().human('one').say('a');
    const path = b.write(homes.claudeHome, ID_A);
    transcript().human('x').say('y').write(homes.claudeHome, ID_B);
    await index.start();
    const briefs: string[] = [];
    index.on('brief', (e: { sessionId: string }) => briefs.push(e.sessionId));
    index.watchBrief(ID_A);
    const had = b.lines(ID_A).length;
    b.human('two').say('b');
    appendFileSync(path, b.lines(ID_A).slice(had).join('\n') + '\n');
    await index.refresh(ID_B);
    await until(() => briefs.includes(ID_A));
    expect(briefs).not.toContain(ID_B);
  });

  it('stop() closes the watchers so later file events do nothing', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    await index.stop();
    const { events } = collect();
    transcript().human('late').say('x').write(homes.claudeHome, ID_B);
    await new Promise((r) => setTimeout(r, 400));
    expect(events).toEqual([]);
  });
});

describe('detail and recentDirs', () => {
  it('detail returns the entry, brief and chain; null for unknown ids', async () => {
    transcript().human('one').say('a').human('two').say('b').write(homes.claudeHome, ID_A);
    await index.start();
    const d = await index.detail(ID_A);
    expect(d?.entry.id).toBe(ID_A);
    expect(d?.brief.stations).toHaveLength(2);
    expect(d?.chain.length).toBe(4);
    expect(await index.detail(ID_B)).toBeNull();
  });

  it('a brief kept without its transcript reader is rebuilt, not reported as a missing session', async () => {
    transcript().human('one').say('a').human('two').say('b').write(homes.claudeHome, ID_A);
    await index.start();
    expect(await index.detail(ID_A)).not.toBeNull();
    // Seen once on a running server and not reproduced since: the brief stayed and the reader was
    // gone, so every later open answered "not found" until the file changed. Plant that state.
    (index as unknown as { retained: Map<string, unknown> }).retained.delete(ID_A);
    const again = await index.detail(ID_A);
    expect(again?.brief.stations).toHaveLength(2);
    expect(again?.chain).toHaveLength(4);
    expect(index.stats()).toMatchObject({ retainedReaders: 1, retainedBriefs: 1 });
  });

  it('more sessions asked for at once than are kept afterwards are all answered', async () => {
    const ids = Array.from({ length: 16 }, (_, i) => `abcdef01-0000-4000-8000-${String(100 + i).padStart(12, '0')}`);
    for (const id of ids) transcript().human('one').say('a').write(homes.claudeHome, id);
    await index.start();
    // The palette's turn search asks about eight sessions together; the kept list holds six.
    const found = await Promise.all(ids.map((id) => index.detail(id)));
    expect(found.filter((d) => d === null)).toHaveLength(0);
    expect(found.every((d) => d?.brief.stations.length === 1)).toBe(true);
    // Once answered, only the kept ones still hold a reader and a brief.
    expect(index.stats()).toMatchObject({ retainedReaders: 6, retainedBriefs: 6 });
  });

  it('subscribing to a session in that state rebuilds it too', async () => {
    transcript().human('one').say('a').write(homes.claudeHome, ID_A);
    await index.start();
    await index.detail(ID_A);
    (index as unknown as { retained: Map<string, unknown> }).retained.delete(ID_A);
    index.watchBrief(ID_A);
    await until(() => index.stats().retainedReaders === 1);
  });

  it('recentDirs lists distinct cwds, newest first, at most 20', async () => {
    for (let i = 0; i < 25; i += 1) {
      const id = `abcdef01-0000-4000-8000-${String(i).padStart(12, '0')}`;
      transcript({ cwd: `/work/p${i}`, start: new Date(Date.UTC(2026, 10, 1, 10, i)).toISOString() })
        .human('t').say('ok').write(homes.claudeHome, id);
    }
    transcript({ cwd: '/work/p24', start: '2026-11-01T09:00:00.000Z' }).human('t').say('ok').write(homes.claudeHome, ID_B);
    await index.start();
    await index.whenScanned();
    const dirs = index.recentDirs();
    expect(dirs).toHaveLength(20);
    expect(dirs[0]).toBe('/work/p24');
    expect(new Set(dirs).size).toBe(20);
  });
});

describe('where a session lives', () => {
  it('is the project it worked in, not the directory its shell stood in last', async () => {
    const b = transcript({ cwd: '/work/alpha' }).human('one');
    for (let i = 0; i < 6; i += 1) b.say(`step ${i}`);
    const lines = b.lines(ID_A);
    const moved = JSON.stringify({ ...JSON.parse(lines.at(-1) as string), uuid: '00000000-0000-4000-8000-00000000aaaa', cwd: '/elsewhere/memory' });
    const dir = join(homes.claudeHome, 'projects', '-work-alpha');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${ID_A}.jsonl`), [...lines, moved].map((l) => `${l}\n`).join(''));
    await index.start();
    expect(index.get(ID_A)).toMatchObject({ cwd: '/work/alpha', project: 'alpha' });
  });

  it('recentDirs offers the directories of sessions the owner ran before those of batch runs', async () => {
    transcript({ cwd: '/work/mine', start: '2026-11-01T09:00:00.000Z' }).human('t').say('ok').write(homes.claudeHome, ID_A);
    transcript({ cwd: '/tmp/batch-1', entrypoint: 'sdk-cli', start: '2026-11-02T09:00:00.000Z' }).sdkPrompt('t').say('ok').write(homes.claudeHome, ID_B);
    await index.start();
    await index.whenScanned();
    expect(index.recentDirs()).toEqual(['/work/mine', '/tmp/batch-1']);
  });
});

describe('memory', () => {
  it('keeps no readers, entries or briefs for sessions nobody watches or details', async () => {
    for (let i = 0; i < 12; i += 1) {
      const id = `abcdef01-0000-4000-8000-${String(i).padStart(12, '0')}`;
      transcript().human(`task ${i}`).say('ok').write(homes.claudeHome, id);
    }
    await index.start();
    await index.whenScanned();
    expect(index.stats()).toMatchObject({ sessions: 12, retainedReaders: 0, retainedEntries: 0, retainedBriefs: 0 });
  });

  it('retains only watched and recently detailed sessions (LRU of 6)', async () => {
    const ids = Array.from({ length: 9 }, (_, i) => `abcdef01-0000-4000-8000-${String(i).padStart(12, '0')}`);
    ids.forEach((id, i) => transcript().human(`task ${i}`).say('ok').write(homes.claudeHome, id));
    await index.start();
    for (const id of ids) await index.detail(id);
    expect(index.stats().retainedReaders).toBe(6);
    expect(index.stats().retainedBriefs).toBe(6);
    index.watchBrief(ids[0] as string);
    await until(() => index.stats().retainedReaders === 7);
    index.unwatchBrief(ids[0] as string);
    expect(index.stats().retainedReaders).toBe(6);
    expect(index.stats().retainedEntries).toBeGreaterThan(0);
  });

  it('updates the entry of a non-retained session when its file changes', async () => {
    const b = transcript().human('one').say('a');
    const path = b.write(homes.claudeHome, ID_A);
    await index.start();
    const before = index.get(ID_A)?.stationCount ?? 0;
    const had = b.lines(ID_A).length;
    b.human('two').say('b');
    appendFileSync(path, b.lines(ID_A).slice(had).join('\n') + '\n');
    await until(() => (index.get(ID_A)?.stationCount ?? 0) > before);
    expect(index.stats()).toMatchObject({ retainedReaders: 0, retainedEntries: 0 });
  });

  it('detail still returns the full chain', async () => {
    transcript().human('one').say('a').human('two').say('b').write(homes.claudeHome, ID_A);
    await index.start();
    const d = await index.detail(ID_A);
    expect(d?.chain).toHaveLength(4);
    expect((await index.detail(ID_A))?.chain).toHaveLength(4);
  });
});

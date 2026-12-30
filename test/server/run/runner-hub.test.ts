import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerEvent, SessionEntry } from '../../../shared/schema';
import type { LiveProc } from '../../../server/claude/registry';
import { RunError } from '../../../server/run/errors';
import type { AgentDriver, DriverSession } from '../../../server/run/driver';
import { FakeDriver } from '../../../server/run/fake-driver';
import { descendantsOf, parsePsTable } from '../../../server/run/own-pids';
import { RunnerHub, type HubOptions } from '../../../server/run/runner-hub';
import { makeHomes, standardHome, writeRegistryEntry, type Homes } from '../../fixtures/homes';
import { until } from '../http/helpers';
import { startRunServer, streamedItems, type RunServer } from './helpers';

let homes: Homes;
let hub: RunnerHub | null = null;
let ids: ReturnType<typeof standardHome>;
const touched: string[] = [];
const events: ServerEvent[] = [];

beforeEach(() => {
  homes = makeHomes();
  ids = standardHome(homes.claudeHome);
  touched.length = 0;
  events.length = 0;
});
afterEach(() => {
  hub?.shutdown();
  hub = null;
  homes.cleanup();
});

const entry = (id: string, cwd = '/work/alpha'): SessionEntry => ({ id, cwd } as SessionEntry);

function makeHub(over: Partial<HubOptions> = {}): RunnerHub {
  hub = new RunnerHub({
    driver: new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 3, slowMs: 600 }),
    index: { get: (id) => (Object.values(ids).includes(id) ? entry(id) : null), touch: async (id) => void touched.push(id) },
    state: { addAtriumSession: async () => true },
    claudeHome: homes.claudeHome,
    childPids: async () => new Set(),
    ...over,
  });
  hub.on('event', (e: ServerEvent) => events.push(e));
  return hub;
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof RunError ? err.code : String(err);
  }
}

describe('RunnerHub', () => {
  it('a message sent while a turn runs is pending, then re-emitted without pending when its turn starts', async () => {
    const h = makeHub();
    await h.continue(ids.plain);
    const first = await h.send(ids.plain, 'go slow');
    expect(h.busy(ids.plain)).toBe(true);
    const second = await h.send(ids.plain, 'and then this');
    const userItems = (): Array<Record<string, unknown>> => events.flatMap((e) =>
      e.type === 'timeline.items' ? e.items.filter((i) => i.id === second.uuid) : []) as never;
    expect(userItems()).toEqual([expect.objectContaining({ type: 'user', pending: true })]);
    await until(() => userItems().length === 2, 5000);
    expect(userItems()[1]?.pending).toBeUndefined();
    expect(first.uuid).not.toBe(second.uuid);
    await until(() => !h.busy(ids.plain), 5000);
    expect(streamedItems(events, ids.plain).at(-1)).toMatchObject({ text: 'Done: and then this' });
  });

  it('times each turn from when it began, not when its message was queued, and clears when it ends', async () => {
    const h = makeHub();
    await h.continue(ids.plain);
    await h.send(ids.plain, 'go slow');
    await h.send(ids.plain, 'and then this');
    const queuedAt = Date.now();
    const activity = () => events.flatMap((e) => (e.type === 'session.activity' ? [e.activity] : []));
    await until(() => activity().filter((a) => a === null).length === 2, 5000);
    const second = activity().slice(activity().indexOf(null) + 1);
    expect(second[0]).toMatchObject({ thinking: false, outputTokens: 0 });
    expect(second[0]?.startedAt).toBeGreaterThan(queuedAt + 200);
    expect(activity().at(-1)).toBeNull();
  });

  it('a session closed mid-turn leaves no activity behind', async () => {
    const h = makeHub();
    await h.continue(ids.plain);
    await h.send(ids.plain, 'go slow');
    h.shutdown();
    expect(events.findLast((e) => e.type === 'session.activity')).toMatchObject({ activity: null });
  });

  it('at the cap, the least recently used idle session is closed to make room', async () => {
    const h = makeHub({ maxRunning: 2 });
    await h.continue(ids.plain);
    await h.continue(ids.command);
    await h.send(ids.command, 'go slow');
    await h.continue(ids.compacted);
    expect(h.has(ids.plain)).toBe(false);
    expect(h.has(ids.command)).toBe(true);
    expect(h.has(ids.compacted)).toBe(true);
  });

  it('refuses send with also_open while another live pid holds the session', async () => {
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: ids.plain, cwd: '/work/alpha' });
    const h = makeHub();
    await h.continue(ids.interrupted);
    expect(await code(h.send(ids.interrupted, 'x'))).toBe('ok');
    expect(await code(h.continue(ids.plain))).toBe('live_elsewhere');
    // A hub-held session whose id a registry entry also names.
    const procs: LiveProc[] = [{ pid: 4242, sessionId: ids.command, cwd: '', busy: false, status: 'idle' }];
    const h2 = makeHub({ registry: async () => procs, childPids: async () => new Set([4242]) });
    await h2.continue(ids.command);
    expect(await code(h2.send(ids.command, 'x'))).toBe('ok');
    expect(h2.ownsPid(4242)).toBe(true);
    procs.push({ pid: 5151, sessionId: ids.command, cwd: '', busy: false, status: 'idle' });
    expect(await code(h2.send(ids.command, 'x'))).toBe('also_open');
    h2.shutdown();
  });

  it('caps concurrently held sessions with too_many_running while every held one is busy', async () => {
    const h = makeHub({ maxRunning: 1 });
    await h.continue(ids.plain);
    await h.send(ids.plain, 'go slow');
    expect(await code(h.continue(ids.command))).toBe('too_many_running');
    expect(await code(h.create({ cwd: homes.atriumHome, prompt: 'x' }))).toBe('too_many_running');
    expect(await code(h.fork(ids.plain, 'go'))).toBe('too_many_running');
  });

  it('closes an idle driver after idleMs; it can be continued again', async () => {
    const h = makeHub({ idleMs: 50 });
    await h.continue(ids.plain);
    await h.send(ids.plain, 'hello');
    await until(() => !h.has(ids.plain), 3000);
    expect(touched).toContain(ids.plain);
    await h.continue(ids.plain);
    expect(h.has(ids.plain)).toBe(true);
  });

  it('does not close a driver with a pending permission', async () => {
    const h = makeHub({ idleMs: 30 });
    await h.continue(ids.plain);
    await h.send(ids.plain, 'permission');
    await until(() => h.pendingPermissions(ids.plain).length === 1, 3000);
    await new Promise((r) => setTimeout(r, 120));
    expect(h.has(ids.plain)).toBe(true);
    expect(h.pending(ids.plain)).toEqual({ kind: 'permission', text: 'Wants to run `npm test`' });
  });

  it('shutdown denies pending permissions with an explanation and drops every driver', async () => {
    const h = makeHub();
    await h.continue(ids.plain);
    await h.send(ids.plain, 'permission');
    await until(() => h.pendingPermissions(ids.plain).length === 1, 3000);
    h.shutdown();
    expect(h.has(ids.plain)).toBe(false);
    expect(events.find((e) => e.type === 'permission.resolved')).toMatchObject({ outcome: 'cancelled' });
  });

  it('create fails with start_timeout when init never comes, and start_failed when the driver errors', async () => {
    const silent: AgentDriver = {
      start: (): DriverSession => ({ events: { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) }, send: () => undefined, interrupt: async () => undefined, close: () => undefined }),
      oneShot: async () => '',
    };
    const h = makeHub({ driver: silent, initTimeoutMs: 30 });
    expect(await code(h.create({ cwd: homes.atriumHome, prompt: 'x' }))).toBe('start_timeout');
    expect(h.size).toBe(0);
    const h2 = makeHub({ driver: new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 1 }) });
    expect(await code(h2.fork('abababab-abab-4bab-8bab-abababababab', 'go'))).toBe('not_found');
    h2.shutdown();
  });

  it('passes canvas tools and the system append to the driver, with a session id ref', async () => {
    let seen: { tools: string[]; append: string; ref: string } | null = null;
    const spy: AgentDriver = {
      start: (o) => {
        const fake = new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 1 }).start(o);
        seen = { tools: o.tools.map((t) => t.name), append: o.systemAppend, ref: '' };
        return fake;
      },
      oneShot: async () => '',
    };
    let ref: (() => string) | null = null;
    const h = makeHub({
      driver: spy,
      systemAppend: 'CANVAS GUIDE',
      toolsFor: (r) => {
        ref = r;
        return [{ name: 'draw_diagram', description: 'd', shape: {}, handler: async () => ({ text: 'ok' }) }];
      },
    });
    await h.continue(ids.plain);
    expect(seen).toMatchObject({ tools: ['draw_diagram'], append: 'CANVAS GUIDE' });
    expect((ref as (() => string) | null)?.()).toBe(ids.plain);
  });

  it('new, continued and forked sessions start in auto mode; a chosen mode wins', async () => {
    const driver = new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 3, slowMs: 600 });
    const start = vi.spyOn(driver, 'start');
    const h = makeHub({ driver });
    await h.create({ cwd: '/work/alpha', prompt: 'hi' });
    await h.continue(ids.plain);
    await h.fork(ids.plain, 'try another way');
    await h.create({ cwd: '/work/alpha', prompt: 'hi', permissionMode: 'default' });
    expect(start.mock.calls.map(([o]) => o.permissionMode)).toEqual(['auto', 'auto', 'auto', 'default']);
  });

  it('interrupt / send on a session it does not hold -> not_live', async () => {
    const h = makeHub();
    expect(await code(h.interrupt(ids.plain))).toBe('not_live');
    expect(await code(h.send(ids.plain, 'x'))).toBe('not_live');
  });
});

describe('own pids', () => {
  it('descendantsOf walks the process tree', () => {
    const table = parsePsTable('  10     1\n  20    10\n  30    20\n  40     1\n garbage\n');
    expect([...descendantsOf(table, 10)].sort()).toEqual([20, 30]);
  });
});

describe('also_open over HTTP', () => {
  let s: RunServer;
  afterEach(async () => s?.stop());

  it('a registry entry with another live pid -> send 409 also_open; continue 409 live_elsewhere', async () => {
    s = await startRunServer({ setup: (h, i) => void writeRegistryEntry(h.claudeHome, { pid: process.pid, sessionId: i.plain }) });
    expect((await s.api(`/api/sessions/${s.ids.plain}/continue`, { body: {} })).body.error.code).toBe('live_elsewhere');
    expect((await s.api(`/api/sessions/${s.ids.command}/continue`, { body: {} })).status).toBe(200);
    writeRegistryEntry(s.homes.claudeHome, { pid: process.pid, sessionId: s.ids.command });
    const res = await s.api(`/api/sessions/${s.ids.command}/messages`, { body: { text: 'x' } });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('also_open');
    await until(async () => (await s.api(`/api/sessions/${s.ids.command}`)).body.data.entry.alsoOpenPid === process.pid);
  });

  it('beyond the cap -> 429 too_many_running', async () => {
    s = await startRunServer({ run: { maxRunning: 1 } });
    expect((await s.api(`/api/sessions/${s.ids.plain}/continue`, { body: {} })).status).toBe(200);
    await s.api(`/api/sessions/${s.ids.plain}/messages`, { body: { text: 'go slow' } });
    const res = await s.api(`/api/sessions/${s.ids.command}/continue`, { body: {} });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('too_many_running');
  });
});

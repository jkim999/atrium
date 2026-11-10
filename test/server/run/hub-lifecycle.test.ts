import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEntry } from '../../../shared/schema';
import type { AgentDriver } from '../../../server/run/driver';
import { RunError } from '../../../server/run/errors';
import { FakeDriver } from '../../../server/run/fake-driver';
import { standingFailure } from '../../../server/run/hub-failure';
import { RunnerHub, type HubOptions } from '../../../server/run/runner-hub';
import { makeHomes, standardHome, type Homes } from '../../fixtures/homes';
import { until } from '../http/helpers';

let homes: Homes;
let ids: ReturnType<typeof standardHome>;
let hub: RunnerHub | null = null;
let starts: string[] = [];
let closes = 0;

beforeEach(() => {
  homes = makeHomes();
  ids = standardHome(homes.claudeHome);
  starts = [];
  closes = 0;
});
afterEach(() => {
  hub?.shutdown();
  hub = null;
  homes.cleanup();
});

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const tail = (uuid: string) => [{ uuid, index: 0, outcome: 'done', seen: true, kind: 'prompt' }];

/** A FakeDriver that counts starts and closes. */
function countingDriver(): AgentDriver {
  const fake = new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 3, slowMs: 600 });
  return {
    start: (o) => {
      starts.push(o.sessionId ?? o.resume ?? '?');
      const s = fake.start(o);
      return { events: s.events, send: (m) => s.send(m), interrupt: () => s.interrupt(), close: () => { closes += 1; s.close(); } };
    },
    oneShot: (o) => fake.oneShot(o),
  };
}

function makeHub(over: Partial<HubOptions> = {}): RunnerHub {
  hub = new RunnerHub({
    driver: countingDriver(),
    index: {
      get: (id) => (Object.values(ids).includes(id) ? ({ id, cwd: '/work/alpha', tail: tail('st-old') } as unknown as SessionEntry) : null),
      touch: async () => undefined,
    },
    state: { addAtriumSession: async () => true },
    claudeHome: homes.claudeHome,
    childPids: async () => new Set(),
    ...over,
  });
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

describe('idle close covers sessions never sent to', () => {
  it('a continued session that is never sent a message closes after idleMs', async () => {
    const h = makeHub({ idleMs: 50 });
    await h.continue(ids.plain);
    expect(h.has(ids.plain)).toBe(true);
    await until(() => !h.has(ids.plain), 3000);
    expect(closes).toBe(1);
  });

  it('a fork starts with its first message, and closes after idleMs once that turn is done', async () => {
    const h = makeHub({ idleMs: 80 });
    const forkId = await h.fork(ids.plain, 'carry on from here');
    expect(h.has(forkId)).toBe(true);
    await until(() => !h.has(forkId), 3000);
  });

  it('a session sent a message right away is not closed while busy', async () => {
    const h = makeHub({ idleMs: 30 });
    await h.continue(ids.plain);
    await h.send(ids.plain, 'go slow');
    await sleep(120);
    expect(h.has(ids.plain)).toBe(true);
  });
});

describe('one driver per session id', () => {
  it('concurrent continues start exactly one driver and both resolve', async () => {
    const h = makeHub({ registry: async () => { await sleep(30); return []; } });
    const results = await Promise.all([code(h.continue(ids.plain)), code(h.continue(ids.plain)), code(h.continue(ids.plain))]);
    expect(results).toEqual(['ok', 'ok', 'ok']);
    expect(starts).toEqual([ids.plain]);
    expect(h.size).toBe(1);
  });

  it('the losers of a concurrent continue get the winner\'s error', async () => {
    const h = makeHub({ registry: async () => { await sleep(20); return [{ pid: 999999, sessionId: ids.plain, cwd: '', busy: false, status: 'idle' }]; } });
    expect(await Promise.all([code(h.continue(ids.plain)), code(h.continue(ids.plain))])).toEqual(['live_elsewhere', 'live_elsewhere']);
    expect(starts).toEqual([]);
  });

  it('parallel creates cannot exceed the cap', async () => {
    const h = makeHub({ maxRunning: 2, state: { addAtriumSession: async () => { await sleep(20); return true; } } });
    await h.continue(ids.plain);
    await h.send(ids.plain, 'go slow');
    const results = await Promise.all([1, 2, 3].map(() => code(h.create({ cwd: homes.atriumHome, prompt: 'go slow' }))));
    expect(h.size).toBeLessThanOrEqual(2);
    expect(results.filter((r) => r === 'too_many_running').length).toBe(2);
  });
});

describe('own pids at init', () => {
  it('refreshes own pids when the session reports init', async () => {
    let calls = 0;
    const h = makeHub({ childPids: async () => { calls += 1; return new Set(); } });
    await h.continue(ids.plain);
    const before = calls;
    await until(() => calls > before, 2000);
  });
});

describe('failures stand until the session moves on', () => {
  const f = { message: 'boom', stationUuid: 'st-1', at: 1000 };
  it('stands while the failed station is still the last', () => {
    expect(standingFailure(f, { uuid: 'st-1', at: 900 })).toBe('boom');
    expect(standingFailure(f, undefined)).toBe('boom');
    expect(standingFailure(null, { uuid: 'st-1', at: 900 })).toBeNull();
  });
  it('stands when the failed message never reached the transcript (an older station is last)', () => {
    expect(standingFailure(f, { uuid: 'st-0', at: 500 })).toBe('boom');
  });
  it('is superseded by a later station from elsewhere (a terminal resume)', () => {
    expect(standingFailure(f, { uuid: 'st-2', at: 2000 })).toBeNull();
  });
  it('the hub records the station the failure ended', async () => {
    const h = makeHub();
    await h.continue(ids.plain);
    const { uuid } = await h.send(ids.plain, 'please fail');
    const got = await until(() => h.failed(ids.plain), 5000);
    expect(got).toMatchObject({ stationUuid: uuid, message: expect.stringContaining('simulated failure') });
  });
});

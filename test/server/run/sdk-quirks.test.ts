/**
 * Real SDK behaviours found in the coordinator's live runs, modelled by the fake driver:
 * init on every turn, a bare idle after resume, folded queued messages, and the diagnostic
 * error result after an interrupt. Plus: driver failures reach the index as `failed`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerEvent, SessionEntry, TimelineItem } from '../../../shared/schema';
import type { AgentDriver } from '../../../server/run/driver';
import { FakeDriver, INTERRUPT_DIAGNOSTIC } from '../../../server/run/fake-driver';
import { DIAGNOSTIC_MESSAGE, RunnerHub, ownerMessage, type HubOptions } from '../../../server/run/runner-hub';
import { makeHomes, standardHome, type Homes } from '../../fixtures/homes';
import { until } from '../http/helpers';
import { startRunServer, streamedItems, type RunServer } from './helpers';

let homes: Homes;
let hub: RunnerHub | null = null;
let ids: ReturnType<typeof standardHome>;
const events: ServerEvent[] = [];
let added = 0;

beforeEach(() => {
  homes = makeHomes();
  ids = standardHome(homes.claudeHome);
  events.length = 0;
  added = 0;
});
afterEach(() => {
  hub?.shutdown();
  hub = null;
  homes.cleanup();
});

function makeHub(over: Partial<HubOptions> & { fold?: boolean } = {}): RunnerHub {
  const { fold, ...rest } = over;
  hub = new RunnerHub({
    driver: new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 3, slowMs: 400, fold }),
    index: {
      get: (id) => (Object.values(ids).includes(id) ? ({ id, cwd: '/work/alpha' } as SessionEntry) : null),
      touch: async () => undefined,
    },
    state: { addAtriumSession: async () => { added += 1; return true; } },
    claudeHome: homes.claudeHome,
    childPids: async () => new Set(),
    ...rest,
  });
  hub.on('event', (e: ServerEvent) => events.push(e));
  return hub;
}

const userVersions = (uuid: string): TimelineItem[] =>
  events.flatMap((e) => (e.type === 'timeline.items' ? e.items.filter((i) => i.id === uuid) : []));
const notices = (id: string): TimelineItem[] => streamedItems(events, id).filter((i) => i.type === 'notice');

describe('live SDK behaviours', () => {
  it('init on every turn is a no-op: the session is recorded once and turns keep working', async () => {
    const h = makeHub();
    const id = await h.create({ cwd: '/work/alpha', prompt: 'first' });
    await until(() => !h.busy(id), 5000);
    await h.send(id, 'second');
    await until(() => streamedItems(events, id).some((i) => i.type === 'assistant_text' && i.text === 'Done: second'), 5000);
    expect(added).toBe(1);
    expect(h.size).toBe(1);
  });

  it('a bare idle right after resume does not end a turn that has not started', async () => {
    // Hold the resumed session's events until the message is sent, so the bare idle surely
    // arrives after the send and before the turn starts (the case this test names).
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const fake = new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 3, slowMs: 400 });
    const seen: string[] = [];
    const gated: AgentDriver = {
      start: (o) => {
        const inner = fake.start(o);
        async function* events() {
          await gate;
          for await (const e of inner.events) {
            seen.push(e.type === 'state' ? `state:${e.state}` : e.type);
            yield e;
          }
        }
        return { events: events(), send: (m) => inner.send(m), interrupt: () => inner.interrupt(), close: () => inner.close() };
      },
      oneShot: (o) => fake.oneShot(o),
    };
    const h = makeHub({ driver: gated });
    await h.continue(ids.plain);
    const { uuid } = await h.send(ids.plain, 'go slow');
    expect(h.busy(ids.plain)).toBe(true);
    release();
    await until(() => seen.includes('state:idle'), 2000);
    expect(seen.slice(0, 2)).toEqual(['init', 'state:idle']);
    expect(h.busy(ids.plain)).toBe(true);
    expect(userVersions(uuid)).toHaveLength(1);
    await until(() => !h.busy(ids.plain), 5000);
  });

  it('a queued message folded into the running turn loses pending when the session goes idle', async () => {
    const h = makeHub({ fold: true });
    await h.continue(ids.plain);
    await h.send(ids.plain, 'go slow');
    await until(() => h.busy(ids.plain));
    const { uuid } = await h.send(ids.plain, 'and also this');
    expect(userVersions(uuid)).toEqual([expect.objectContaining({ pending: true })]);
    await until(() => !h.busy(ids.plain), 5000);
    await until(() => userVersions(uuid).length === 2);
    expect((userVersions(uuid)[1] as { pending?: boolean }).pending).toBeUndefined();
  });

  it('an interrupt the owner asked for ends as an info notice, not a failure, and the next message works', async () => {
    const h = makeHub();
    await h.continue(ids.plain);
    await h.send(ids.plain, 'please ask permission');
    await until(() => h.pendingPermissions(ids.plain).length === 1, 5000);
    await h.interrupt(ids.plain);
    await until(() => !h.busy(ids.plain), 5000);
    expect(h.failed(ids.plain)).toBeNull();
    expect(notices(ids.plain).map((n) => (n as { level: string; text: string }).text)).toEqual(['Interrupted']);
    expect(streamedItems(events, ids.plain).find((i) => i.type === 'tool')).toMatchObject({ status: 'error' });
    expect(JSON.stringify(events)).not.toContain('[ede_diagnostic]');
    await h.send(ids.plain, 'after the interrupt');
    await until(() => streamedItems(events, ids.plain).some((i) => i.type === 'assistant_text' && i.text === 'Done: after the interrupt'), 5000);
  });

  it('a diagnostic error without an interrupt is shown as a plain sentence and marks the session failed', () => {
    expect(ownerMessage(INTERRUPT_DIAGNOSTIC)).toBe(DIAGNOSTIC_MESSAGE);
    expect(ownerMessage('API Error: overloaded')).toBe('API Error: overloaded');
  });
});

describe('driver failures reach attention', () => {
  let s: RunServer;
  afterEach(async () => s?.stop());

  const entryOf = async (id: string): Promise<SessionEntry> => (await s.api(`/api/sessions/${id}`)).body.data.entry;

  it('a crash marks the session failed with "Stopped on an error" until the next message is sent', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'crash now' } });
    await until(() => s.runner.failed(id) !== null && !s.runner.has(id), 5000);
    const failed = await until(async () => {
      const e = await entryOf(id);
      return e.attention === 'failed' && e;
    }, 5000);
    expect(failed.standing).toMatch(/^Stopped on an error/);
    expect(failed.standing).toContain('Claude Code stopped unexpectedly.');
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'all good' } });
    await until(async () => (await entryOf(id)).attention !== 'failed', 5000);
    expect(s.runner.failed(id)).toBeNull();
  });

  it('a driver error result marks the session failed', async () => {
    s = await startRunServer();
    const id = s.ids.plain;
    await s.api(`/api/sessions/${id}/continue`, { body: {} });
    await s.api(`/api/sessions/${id}/messages`, { body: { text: 'please fail' } });
    const e = await until(async () => {
      const got = await entryOf(id);
      return got.attention === 'failed' && got;
    }, 5000);
    expect(e.standing).toMatch(/^Stopped on an error: simulated failure/);
  });
});

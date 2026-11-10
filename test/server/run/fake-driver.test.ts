import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiagramSpecSchema, OptionsSpecSchema, PlanSpecSchema, SummarySchema, type TimelineItem } from '../../../shared/schema';
import { entriesToTimeline } from '../../../server/brief/timeline';
import { activeChain } from '../../../server/claude/chain';
import { parseLine, type RawEntry } from '../../../server/claude/transcript';
import type { CanvasToolDef, DriverEvent, DriverPermissionAsk, DriverPermissionReply, DriverSession, StartOptions } from '../../../server/run/driver';
import { FakeDriver } from '../../../server/run/fake-driver';
import { SAMPLE_DIAGRAM, SAMPLE_OPTIONS, SAMPLE_PLAN } from '../../../server/run/fake-script';
import { makeHomes, standardHome, type Homes } from '../../fixtures/homes';

let homes: Homes;
beforeEach(() => {
  homes = makeHomes();
});
afterEach(() => homes.cleanup());

type Run = { events: DriverEvent[]; next(pred: (e: DriverEvent) => boolean): Promise<DriverEvent> };

/** Consume a session's events in the background. */
function consume(session: DriverSession): Run & { done: Promise<unknown> } {
  const events: DriverEvent[] = [];
  const waker: { wake: (() => void) | null } = { wake: null };
  const done = (async () => {
    for await (const e of session.events) {
      events.push(e);
      waker.wake?.();
    }
  })();
  done.catch(() => undefined).finally(() => waker.wake?.());
  return {
    events,
    done,
    async next(pred) {
      for (let seen = 0; ; ) {
        const hit = events.slice(seen).find(pred);
        if (hit) return hit;
        seen = 0;
        await new Promise<void>((r) => {
          waker.wake = r;
          setTimeout(r, 50);
        });
      }
    },
  };
}

function start(over: Partial<StartOptions> = {}, onPermission?: (a: DriverPermissionAsk) => Promise<DriverPermissionReply>): DriverSession {
  const driver = new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 2, slowMs: 600 });
  return driver.start({
    cwd: '/work/fake', permissionMode: 'default', tools: [], systemAppend: '',
    onPermission: onPermission ?? (async () => ({ behavior: 'allow', always: false })), ...over,
  });
}

async function turn(s: DriverSession, run: Run, text: string): Promise<string> {
  const uuid = randomUUID();
  const before = run.events.length;
  s.send({ uuid, text });
  // The idle that ends this turn follows its `running` (a resume also reports a bare idle first).
  const endOfTurn = (): DriverEvent | undefined => {
    const running = run.events.findIndex((x, i) => i >= before && x.type === 'state' && x.state === 'running');
    return running < 0 ? undefined : run.events.find((x, i) => i > running && x.type === 'state' && x.state === 'idle');
  };
  await run.next((e) => e === endOfTurn());
  return uuid;
}

function fileTimeline(path: string): TimelineItem[] {
  const entries = readFileSync(path, 'utf8').split('\n').filter((l) => l !== '').map((l) => parseLine(l) as RawEntry);
  return entriesToTimeline(activeChain(entries));
}

/** Last version of each streamed item, in first-seen order (what an upserting client holds). */
function streamed(events: DriverEvent[]): TimelineItem[] {
  const byId = new Map<string, TimelineItem>();
  for (const e of events) if (e.type === 'items') for (const i of e.items) byId.set(i.id, i);
  return [...byId.values()];
}

const transcriptPath = (id: string, cwd = '/work/fake'): string =>
  join(homes.claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`);

async function initOf(run: Run): Promise<string> {
  const init = await run.next((e) => e.type === 'init');
  return init.type === 'init' ? init.sessionId : '';
}

describe('FakeDriver', () => {
  it('streams "Done: <prompt>" and writes a transcript whose timeline matches the stream', async () => {
    const s = start({ sessionId: '55555555-5555-4555-8555-555555555555' });
    const run = consume(s);
    const id = await initOf(run);
    expect(id).toBe('55555555-5555-4555-8555-555555555555');
    const uuid = await turn(s, run, 'hello');
    const deltas = run.events.flatMap((e) => (e.type === 'delta' ? [e.text] : []));
    expect(deltas.join('')).toBe('Done: hello');
    expect(run.events.find((e) => e.type === 'turn_started')).toEqual({ type: 'turn_started', uuid });
    const file = fileTimeline(transcriptPath(id));
    expect(file.map((i) => i.id)).toEqual([uuid, ...streamed(run.events).map((i) => i.id)]);
    expect(file.at(-1)).toMatchObject({ type: 'assistant_text', text: 'Done: hello' });
    const first = JSON.parse(readFileSync(transcriptPath(id), 'utf8').split('\n')[0] as string);
    expect(first).toMatchObject({ type: 'user', uuid, origin: { kind: 'human' }, sessionId: id, message: { content: 'hello' } });
    s.close();
  });

  it('permission: asks for Bash npm test; allow completes the tool', async () => {
    const asks: DriverPermissionAsk[] = [];
    const s = start({}, async (a) => {
      asks.push(a);
      return { behavior: 'allow', always: false };
    });
    const run = consume(s);
    const id = await initOf(run);
    await turn(s, run, 'please ask permission');
    expect(asks[0]).toMatchObject({ toolName: 'Bash', input: { command: 'npm test' }, allowAlways: true });
    const items = streamed(run.events);
    expect(items.find((i) => i.type === 'tool')).toMatchObject({ name: 'Bash', status: 'ok', result: 'Tests passed: 12 of 12' });
    expect(fileTimeline(transcriptPath(id)).slice(1).map((i) => [i.id, i.type === 'tool' ? i.status : ''])).toEqual(items.map((i) => [i.id, i.type === 'tool' ? i.status : '']));
    s.close();
  });

  it('permission deny: the reply mentions the message', async () => {
    const s = start({}, async () => ({ behavior: 'deny', message: 'The owner denied this: use pnpm' }));
    const run = consume(s);
    await initOf(run);
    await turn(s, run, 'permission');
    const text = streamed(run.events).filter((i) => i.type === 'assistant_text').map((i) => (i.type === 'assistant_text' ? i.text : ''));
    expect(text.join(' ')).toContain('use pnpm');
    s.close();
  });

  it('question: AskUserQuestion with one two-option question; the answer comes back', async () => {
    const s = start({}, async (a) => ({ behavior: 'allow', always: false, updatedInput: { ...a.input, answers: { 'Which database should it use?': 'Postgres' } } }));
    const run = consume(s);
    await initOf(run);
    await turn(s, run, 'a question for you');
    const items = streamed(run.events);
    expect(items.find((i) => i.type === 'tool')).toMatchObject({ name: 'AskUserQuestion', status: 'ok' });
    expect(items.at(-1)).toMatchObject({ text: 'Going with Postgres.' });
    s.close();
  });

  it('diagram without canvas tools -> tool error "canvas tools not available"; with tools -> handler called', async () => {
    const s = start();
    const run = consume(s);
    await initOf(run);
    await turn(s, run, 'draw a diagram');
    expect(streamed(run.events).find((i) => i.type === 'tool')).toMatchObject({ name: 'mcp__atrium__draw_diagram', status: 'error', result: 'canvas tools not available' });
    s.close();

    const calls: unknown[] = [];
    const tool: CanvasToolDef = { name: 'draw_plan', description: 'x', shape: {}, handler: async (args) => {
      calls.push(args);
      return { text: 'Created visual v1.' };
    } };
    const s2 = start({ tools: [tool] });
    const run2 = consume(s2);
    await initOf(run2);
    await turn(s2, run2, 'make a plan');
    expect(calls).toEqual([{ title: 'Token cache plan', ...SAMPLE_PLAN }]);
    expect(streamed(run2.events).find((i) => i.type === 'tool')).toMatchObject({ status: 'ok', result: 'Created visual v1.', summary: 'canvas: Token cache plan' });
    s2.close();
  });

  it('sample visuals are valid against the shared schemas', () => {
    expect(DiagramSpecSchema.parse(SAMPLE_DIAGRAM).nodes.map((n) => n.label)).toEqual(['Client', 'Gateway', 'Token service', 'DB', 'Cache']);
    expect(SAMPLE_DIAGRAM.edges.some((e) => e.from === 'gateway' && e.to === 'db')).toBe(true);
    expect(SAMPLE_DIAGRAM.groups.length).toBeGreaterThan(0);
    expect(SAMPLE_DIAGRAM.edges.every((e) => e.label)).toBe(true);
    expect(() => PlanSpecSchema.parse(SAMPLE_PLAN)).not.toThrow();
    expect(() => OptionsSpecSchema.parse(SAMPLE_OPTIONS)).not.toThrow();
  });

  it('[canvas] prompt -> "Noted: <first 80 chars>"', async () => {
    const s = start();
    const run = consume(s);
    await initOf(run);
    await turn(s, run, `[canvas] ${'x'.repeat(100)}`);
    expect(streamed(run.events).at(-1)).toMatchObject({ text: `Noted: ${'x'.repeat(80)}` });
    s.close();
  });

  it('slow + interrupt: partial text kept, interrupt marker written, stream and file agree', async () => {
    const s = start();
    const run = consume(s);
    const id = await initOf(run);
    s.send({ uuid: randomUUID(), text: 'go slow' });
    await run.next((e) => e.type === 'delta');
    await s.interrupt();
    await run.next((e) => e.type === 'state' && e.state === 'idle');
    const items = streamed(run.events);
    expect(items.at(-1)).toMatchObject({ type: 'notice', text: 'Interrupted' });
    expect(fileTimeline(transcriptPath(id)).slice(1).map((i) => i.id)).toEqual(items.map((i) => i.id));
    s.close();
  });

  it('interrupt while a permission is parked: the ask signal aborts and the tool fails', async () => {
    let signal: AbortSignal | null = null;
    const s = start({}, (a) => {
      signal = a.signal;
      return new Promise((resolve) => a.signal.addEventListener('abort', () => resolve({ behavior: 'deny', message: 'cancelled' })));
    });
    const run = consume(s);
    const id = await initOf(run);
    s.send({ uuid: randomUUID(), text: 'permission' });
    await run.next((e) => e.type === 'items' && e.items.some((i) => i.type === 'tool'));
    await new Promise((r) => setTimeout(r, 20));
    await s.interrupt();
    await run.next((e) => e.type === 'state' && e.state === 'idle');
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    const items = streamed(run.events);
    expect(items.find((i) => i.type === 'tool')).toMatchObject({ status: 'error' });
    expect(fileTimeline(transcriptPath(id)).slice(1).map((i) => [i.id, i.type === 'tool' ? i.status : ''])).toEqual(items.map((i) => [i.id, i.type === 'tool' ? i.status : '']));
    s.close();
  });

  it('fail: an API-error notice (as in the file) and an error event', async () => {
    const s = start();
    const run = consume(s);
    const id = await initOf(run);
    await turn(s, run, 'fail now');
    expect(run.events.find((e) => e.type === 'error')).toEqual({ type: 'error', message: 'API Error: simulated failure' });
    const notice = streamed(run.events).find((i) => i.type === 'notice');
    expect(notice).toMatchObject({ level: 'error', text: 'API Error: simulated failure' });
    expect(fileTimeline(transcriptPath(id)).at(-1)).toEqual(expect.objectContaining({ id: notice?.id, level: 'error' }));
    s.close();
  });

  it('crash: the events iterator throws', async () => {
    const s = start();
    const run = consume(s);
    await initOf(run);
    s.send({ uuid: randomUUID(), text: 'crash please' });
    await expect(run.done).rejects.toThrow(/exited/);
  });

  it('resume appends to the existing transcript; fork copies it under a new id at its first turn', async () => {
    const ids = standardHome(homes.claudeHome);
    const original = transcriptPath(ids.plain, '/work/alpha');
    const before = fileTimeline(original).length;
    const s = start({ resume: ids.plain, cwd: '/work/alpha' });
    const run = consume(s);
    expect(await initOf(run)).toBe(ids.plain);
    const uuid = await turn(s, run, 'one more thing');
    const after = fileTimeline(original);
    expect(after.length).toBe(before + 2);
    expect(after.find((i) => i.id === uuid)).toMatchObject({ type: 'user', text: 'one more thing' });
    s.close();

    const forkId = randomUUID();
    const f = start({ resume: ids.plain, fork: true, sessionId: forkId, cwd: '/work/alpha' });
    const frun = consume(f);
    expect(await initOf(frun)).toBe(forkId);
    // Like the real CLI: no file for the fork until its first turn.
    expect(existsSync(transcriptPath(forkId, '/work/alpha'))).toBe(false);
    await turn(f, frun, 'branch off');
    expect(fileTimeline(transcriptPath(forkId, '/work/alpha')).length).toBe(after.length + 2);
    expect(fileTimeline(original).length).toBe(after.length);
    f.close();
  });

  it('resume of an unknown session -> error then closed', async () => {
    const s = start({ resume: randomUUID() });
    const run = consume(s);
    await run.next((e) => e.type === 'closed');
    expect(run.events[0]).toMatchObject({ type: 'error', message: expect.stringContaining('No conversation found') });
  });

  it('oneShot returns a valid Summary unless the prompt contains BADJSON', async () => {
    const d = new FakeDriver({ claudeHome: homes.claudeHome, stepMs: 1 });
    expect(SummarySchema.parse(JSON.parse(await d.oneShot({ prompt: 'sum up', model: 'm' }))).model).toBe('m');
    await expect(d.oneShot({ prompt: 'BADJSON', model: 'm' }).then((t) => JSON.parse(t))).rejects.toThrow();
  });
});

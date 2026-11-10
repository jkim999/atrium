/**
 * The hub driven through the real SdkSession + LiveMapper by realistic SDK frame sequences
 * (scripted-sdk.ts), checking hub state across the real order and that every streamed item
 * has the id, type and station `entriesToTimeline` derives from the same turn's transcript.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerEvent, SessionEntry, TimelineItem } from '../../../shared/schema';
import { entriesToTimeline } from '../../../server/brief/timeline';
import { RunnerHub } from '../../../server/run/runner-hub';
import { SdkDriver } from '../../../server/run/sdk-driver';
import { until } from '../http/helpers';
import { streamedItems } from './helpers';
import { plainTurn, scriptedSdk, streamedText, type Script, type ScriptedSdk, type Step } from './scripted-sdk';

const KNOWN = '11111111-1111-4111-8111-111111111111';
let hub: RunnerHub | null = null;
let events: ServerEvent[] = [];

afterEach(() => {
  hub?.shutdown();
  hub = null;
  events = [];
});

function start(script: Script): { h: RunnerHub; sdk: ScriptedSdk } {
  const sdk = scriptedSdk(script);
  hub = new RunnerHub({
    driver: new SdkDriver(sdk.queryFn),
    index: { get: (id) => (id === KNOWN ? ({ id, cwd: '/tmp', tail: [] } as unknown as SessionEntry) : null), touch: async () => undefined },
    state: { addAtriumSession: async () => true },
    claudeHome: '/nonexistent',
    childPids: async () => new Set(),
    registry: async () => [],
  });
  hub.on('event', (e: ServerEvent) => events.push(e));
  return { h: hub, sdk };
}

/** Hub-made notices (`error-…`, `interrupt-…`) have no transcript twin; everything else must. */
const fromStream = (id: string): TimelineItem[] =>
  streamedItems(events, id).filter((i) => !/^(error|interrupt)-/.test(i.id));
/** By id: the order the stream first showed an item in (a pending copy comes early) is the client's to place. */
const shape = (items: TimelineItem[]) =>
  items.map((i) => ({ id: i.id, type: i.type, station: i.stationUuid })).sort((a, b) => a.id.localeCompare(b.id));

function expectParity(sdk: ScriptedSdk, id: string): void {
  const reload = entriesToTimeline(sdk.transcript.get(id) ?? []);
  expect(shape(fromStream(id))).toEqual(shape(reload));
  const live = new Map(fromStream(id).map((i) => [i.id, i]));
  for (const r of reload) {
    const l = live.get(r.id);
    if (r.type === 'assistant_text' || r.type === 'thinking' || r.type === 'user') expect((l as { text: string }).text).toBe(r.text);
    if (r.type === 'tool') expect(l).toMatchObject({ status: r.status, result: r.result });
    if (r.type === 'notice') expect(l).toMatchObject({ level: r.level, text: r.text });
  }
}

const idle = (h: RunnerHub, id: string) => until(() => h.has(id) && !h.busy(id), 3000);

describe('hub over SdkSession with realistic SDK frames', () => {
  it('create: a full turn streams items whose ids equal the transcript-derived ids', async () => {
    const { h, sdk } = start((text, c) => plainTurn(text, c.turn));
    const id = await h.create({ cwd: '/tmp', prompt: 'the tests' });
    await idle(h, id);
    expectParity(sdk, id);
    expect(streamedItems(events, id).find((i) => i.type === 'tool')).toMatchObject({ status: 'ok', result: 'all passed' });
    expect(streamedItems(events, id).some((i) => i.type === 'assistant_text' && i.streaming === true)).toBe(false);
    expect(h.failed(id)).toBeNull();
  });

  it('idle before result (the other order) ends the turn the same way', async () => {
    const { h, sdk } = start((text, c) => plainTurn(text, c.turn, { idleFirst: true }));
    const id = await h.create({ cwd: '/tmp', prompt: 'x' });
    await idle(h, id);
    expectParity(sdk, id);
  });

  it('continue: init then a bare idle before any turn, then a send runs normally', async () => {
    const { h, sdk } = start((text, c) => plainTurn(text, c.turn));
    await h.continue(KNOWN);
    await until(() => sdk.frames.some((f) => f.type === 'system' && (f as { subtype?: string }).subtype === 'session_state_changed'), 2000);
    await h.send(KNOWN, 'after resume');
    expect(h.busy(KNOWN)).toBe(true);
    await idle(h, KNOWN);
    expectParity(sdk, KNOWN);
  });

  it('a message sent during a turn is pending, then gets its own turn and station', async () => {
    const { h, sdk } = start((text, c) => plainTurn(text, c.turn, { waitMs: c.turn === 1 ? 80 : undefined }));
    const id = await h.create({ cwd: '/tmp', prompt: 'first' });
    const second = await h.send(id, 'second');
    const pendingCopies = () => events.flatMap((e) => (e.type === 'timeline.items' ? e.items.filter((i) => i.id === second.uuid) : []));
    expect(pendingCopies()[0]).toMatchObject({ pending: true });
    await until(() => pendingCopies().length === 2 && !h.busy(id), 3000);
    expect(pendingCopies()[1]).not.toHaveProperty('pending');
    expectParity(sdk, id);
  });

  it('a synthetic report (/context) is text; a later error result in the same turn still shows', async () => {
    const turn: Step[] = [
      { kind: 'assistant', msgId: 'msg_ctx', model: '<synthetic>', block: { type: 'text', text: '| Context | 12% |' } },
      { kind: 'result', subtype: 'error_during_execution', isError: true, errors: ['boom'] },
      { kind: 'state', state: 'idle' },
    ];
    const { h, sdk } = start(() => turn);
    const id = await h.create({ cwd: '/tmp', prompt: '/context' });
    await until(() => h.failed(id) !== null, 3000);
    const items = streamedItems(events, id);
    expect(items.find((i) => i.id === 'msg_ctx:t0')).toMatchObject({ type: 'assistant_text', text: '| Context | 12% |' });
    expect(items.filter((i) => i.type === 'notice' && i.level === 'error').map((i) => (i as { text: string }).text)).toEqual(['boom']);
    expectParity(sdk, id);
  });

  it('an API error message shows once (no second notice for the error result) and matches the transcript', async () => {
    const turn: Step[] = [
      { kind: 'state', state: 'running' },
      { kind: 'assistant', msgId: 'msg_err', model: '<synthetic>', error: 'rate_limit', block: { type: 'text', text: 'API Error: rate limited' } },
      { kind: 'result', subtype: 'success', isError: true, errors: ['API Error: rate limited'] },
      { kind: 'state', state: 'idle' },
    ];
    const { h, sdk } = start(() => turn);
    const id = await h.create({ cwd: '/tmp', prompt: 'x' });
    await until(() => h.failed(id) !== null && !h.busy(id), 3000);
    expect(streamedItems(events, id).filter((i) => i.type === 'notice')).toHaveLength(1);
    expectParity(sdk, id);
  });

  it('a local command (no running state, no stream) still ends the turn and shows its output', async () => {
    const turn: Step[] = [{ kind: 'local_output', content: 'Total cost: $0.01' }, { kind: 'result', subtype: 'success', isError: false }];
    const { h, sdk } = start(() => turn);
    const id = await h.create({ cwd: '/tmp', prompt: '/cost' });
    await idle(h, id);
    expect(streamedItems(events, id).find((i) => i.type === 'notice')).toMatchObject({ level: 'info', text: 'Total cost: $0.01' });
    expectParity(sdk, id);
  });

  it('interrupt mid-turn: an info notice, not a failure; the next message works', async () => {
    const { h, sdk } = start((text, c) => plainTurn(text, c.turn, { waitMs: c.turn === 1 ? 200 : undefined }));
    const id = await h.create({ cwd: '/tmp', prompt: 'long' });
    await until(() => streamedItems(events, id).some((i) => i.type === 'tool'), 2000);
    await h.interrupt(id);
    await idle(h, id);
    expect(h.failed(id)).toBeNull();
    expect(streamedItems(events, id).filter((i) => i.type === 'notice').map((i) => (i as { text: string }).text)).toEqual(['Interrupted']);
    await h.send(id, 'again');
    await until(() => streamedItems(events, id).some((i) => i.type === 'assistant_text' && i.text === 'Done: again'), 3000);
    expect(sdk.transcript.get(id)?.length).toBeGreaterThan(0);
  });

  it('a permission ask parks the turn until the owner answers', async () => {
    const { h, sdk } = start((text, c) => plainTurn(text, c.turn, { ask: true }));
    const id = await h.create({ cwd: '/tmp', prompt: 'run it' });
    const [req] = await until(() => { const p = h.pendingPermissions(id); return p.length === 1 && p; }, 2000);
    expect(h.busy(id)).toBe(true);
    expect(h.resolvePermission(req!.id, { decision: 'allow' } as never)).toBe(true);
    await idle(h, id);
    expectParity(sdk, id);
  });

  it('streamed text that a retry cut off is finalised, never left streaming', async () => {
    const turn: Step[] = [
      { kind: 'state', state: 'running' },
      { kind: 'stream', event: { type: 'message_start', message: { id: 'msg_cut' } } },
      { kind: 'stream', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { kind: 'stream', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Part' } } },
      ...streamedText('msg_retry', 0, 'Whole answer', true),
      { kind: 'result', subtype: 'success', isError: false },
      { kind: 'state', state: 'idle' },
    ];
    const { h } = start(() => turn);
    const id = await h.create({ cwd: '/tmp', prompt: 'x' });
    await idle(h, id);
    expect(streamedItems(events, id).filter((i) => i.type === 'assistant_text' && i.streaming === true)).toEqual([]);
  });
});

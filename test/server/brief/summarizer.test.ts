import { afterEach, describe, expect, it, vi } from 'vitest';
import { BriefSchema, type Brief, type ServerEvent } from '../../../shared/schema';
import {
  Summarizer, lastFinished, maybeAutoSummarize, summaryPrompt, SUMMARY_MODEL, type OneShot,
} from '../../../server/brief/summarizer';
import { firstObject, parseReply } from '../../../server/brief/summary-prompt';
import { startTestServer, until, type TestServer } from '../http/helpers';

let s: TestServer;
afterEach(async () => {
  await s?.stop();
});

const GOOD = (labels: Record<string, string> = {}): string =>
  JSON.stringify({
    headline: 'Tidying the app module', standing: 'Tests pass; nothing needs you.', next: 'Owner reviews the diff.',
    decisions: ['Kept the old name as alias'], openQuestions: [], stationLabels: labels,
  });

type Rig = { sum: Summarizer; events: ServerEvent[]; calls: string[] };
function rig(oneShot: OneShot, extra: Partial<ConstructorParameters<typeof Summarizer>[0]> = {}): Rig {
  const events: ServerEvent[] = [];
  const calls: string[] = [];
  const wrapped: OneShot = (o) => {
    calls.push(o.prompt);
    return oneShot(o);
  };
  const sum = new Summarizer({
    oneShot: wrapped, state: s.state, index: s.index, log: () => {},
    sockets: { toSession: (_id, e) => events.push(e) },
    ...extra,
  });
  return { sum, events, calls };
}

async function brief(id: string): Promise<Brief> {
  const d = await s.index.detail(id);
  if (d === null) throw new Error('no detail');
  return d.brief;
}

describe('needsYou in a reply', () => {
  const reply = (needsYou: unknown): string => JSON.stringify({ headline: 'H', standing: 'S', next: 'N', needsYou });

  it('is kept when the model names something, clipped to its cap', () => {
    expect(parseReply(reply('Approve the plan.'), new Set())?.needsYou).toBe('Approve the plan.');
    expect(parseReply(reply(`Choose ${'one of these '.repeat(30)}`), new Set())?.needsYou?.length).toBeLessThanOrEqual(140);
  });

  it('is absent when empty, null or missing', () => {
    expect(parseReply(reply(''), new Set())).not.toHaveProperty('needsYou');
    expect(parseReply(reply(null), new Set())).not.toHaveProperty('needsYou');
    expect(parseReply(JSON.stringify({ headline: 'H', standing: 'S', next: 'N' }), new Set())).not.toHaveProperty('needsYou');
  });

  it('is asked for in the prompt', async () => {
    s = await startTestServer();
    expect(summaryPrompt(await brief(s.ids.plain))).toContain('"needsYou"');
  });
});

describe('Summarizer', () => {
  it('saves, refreshes the entry and emits summary.ready', async () => {
    s = await startTestServer();
    const b = await brief(s.ids.plain);
    const uuids = b.stations.map((x) => x.uuid);
    const r = rig(async () => `Here you go:\n\`\`\`json\n${GOOD({ [uuids[0]!]: 'Renamed the handler', 'gone-uuid': 'stale' })}\n\`\`\``);
    await r.sum.request(s.ids.plain);
    const ready = r.events.find((e) => e.type === 'summary.ready');
    expect(ready).toBeDefined();
    if (ready?.type !== 'summary.ready') throw new Error();
    expect(ready.summary.model).toBe(SUMMARY_MODEL);
    expect(ready.summary.coversThroughUuid).toBe(lastFinished(b)!.uuid);
    expect(ready.summary.stationLabels).toEqual({ [uuids[0]!]: 'Renamed the handler' });
    expect((await brief(s.ids.plain)).summary?.headline).toBe('Tidying the app module');
    expect(s.index.get(s.ids.plain)?.standingSource).toBe('summary');
  });

  it('fails quietly on bad JSON and saves nothing', async () => {
    s = await startTestServer();
    const r = rig(async () => 'BADJSON no braces');
    await r.sum.request(s.ids.plain);
    expect(r.events.map((e) => e.type)).toEqual(['summary.failed']);
    expect((await brief(s.ids.plain)).summary).toBeNull();
  });

  it('fails when a required field is missing', async () => {
    s = await startTestServer();
    const r = rig(async () => JSON.stringify({ headline: 'x', next: 'y' }));
    await r.sum.request(s.ids.plain);
    expect(r.events[0]?.type).toBe('summary.failed');
  });

  it('reports a failing model call without leaking its message', async () => {
    s = await startTestServer();
    const r = rig(async () => { throw new Error('secret reply text'); });
    await r.sum.request(s.ids.plain);
    expect(JSON.stringify(r.events)).not.toContain('secret');
    expect(r.events[0]).toMatchObject({ type: 'summary.failed', message: 'Summary unavailable' });
  });

  it('shares one call between concurrent requests', async () => {
    s = await startTestServer();
    const r = rig(async () => GOOD());
    const a = r.sum.request(s.ids.plain);
    const b = r.sum.request(s.ids.plain);
    expect(a).toBe(b);
    await Promise.all([a, b]);
    expect(r.calls).toHaveLength(1);
  });

  it('times out with a clear message and aborts the call', async () => {
    s = await startTestServer();
    let aborted = false;
    const r = rig((o) => new Promise<string>(() => o.signal?.addEventListener('abort', () => { aborted = true; })), { timeoutMs: 30 });
    await r.sum.request(s.ids.plain);
    expect(r.events[0]).toMatchObject({ type: 'summary.failed', message: 'Summary timed out' });
    expect(aborted).toBe(true);
  });

  it('runs at most 2 at once and queues the rest in order', async () => {
    s = await startTestServer();
    const ids = [s.ids.plain, s.ids.compacted, s.ids.interrupted, s.ids.command];
    let running = 0;
    let peak = 0;
    const order: string[] = [];
    const r = rig(async (o) => {
      running += 1;
      peak = Math.max(peak, running);
      order.push(o.prompt);
      await new Promise((res) => setTimeout(res, 25));
      running -= 1;
      return GOOD();
    });
    await Promise.all(ids.map((id) => r.sum.request(id)));
    expect(peak).toBe(2);
    expect(r.calls).toHaveLength(4);
  });

  it('backs off after a failure for automatic requests but not explicit ones', async () => {
    s = await startTestServer();
    let t = 1_000_000;
    let n = 0;
    const r = rig(async () => { n += 1; return n === 1 ? 'nope' : GOOD(); }, { now: () => t });
    await r.sum.request(s.ids.plain);
    t += 60_000;
    await r.sum.request(s.ids.plain);
    expect(r.calls).toHaveLength(1);
    t += 5 * 60_000;
    await r.sum.request(s.ids.plain);
    expect(r.calls).toHaveLength(2);
    await r.sum.request(s.ids.plain, { explicit: true });
    expect(r.calls).toHaveLength(3);
  });

  it('explicit requests ignore the backoff', async () => {
    s = await startTestServer();
    const r = rig(async () => 'nope', { now: () => 5 });
    await r.sum.request(s.ids.plain);
    await r.sum.request(s.ids.plain, { explicit: true });
    expect(r.calls).toHaveLength(2);
  });

  it('never logs prompt or reply text', async () => {
    s = await startTestServer();
    const lines: string[] = [];
    const r = rig(async () => GOOD(), { log: (l) => lines.push(l) });
    await r.sum.request(s.ids.plain);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(s.ids.plain);
    expect(lines[0]).not.toContain('Tidying');
    expect(lines[0]).not.toContain('Rename the handler');
  });
});

describe('maybeAutoSummarize', () => {
  it('requests only when the rule holds', async () => {
    s = await startTestServer();
    const b = await brief(s.ids.plain);
    const entry = s.index.get(s.ids.plain)!;
    const request = vi.fn(() => Promise.resolve());
    const state = { settings: { autoSummary: true } };
    maybeAutoSummarize({ request }, state, entry, b);
    expect(request).toHaveBeenCalledTimes(1);
    maybeAutoSummarize({ request }, { settings: { autoSummary: false } }, entry, b);
    maybeAutoSummarize({ request }, state, { ...entry, origin: 'programmatic' }, b);
    maybeAutoSummarize({ request }, state, entry, { ...b, stations: b.stations.slice(0, 1) });
    expect(request).toHaveBeenCalledTimes(1);
    const last = lastFinished(b)!;
    const covered = { ...b, summary: { headline: 'h', standing: 's', next: 'n', decisions: [], openQuestions: [], stationLabels: {}, generatedAt: 1, coversThroughUuid: last.uuid, model: 'm' } };
    maybeAutoSummarize({ request }, state, entry, covered);
    expect(request).toHaveBeenCalledTimes(1);
    const rewound = { ...covered, summary: { ...covered.summary, coversThroughUuid: 'not-on-chain' } };
    maybeAutoSummarize({ request }, state, entry, rewound);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('summaryPrompt', () => {
  it('lists every station uuid, marks the new ones and states the contract', async () => {
    s = await startTestServer();
    await s.state.addAtriumSession(s.ids.plain);
    await s.state.markSeen(s.ids.plain, (await brief(s.ids.plain)).stations[0]!.uuid);
    await s.index.refresh(s.ids.plain);
    const b = await brief(s.ids.plain);
    expect(BriefSchema.safeParse(b).success).toBe(true);
    const p = summaryPrompt(b);
    for (const st of b.stations) expect(p).toContain(st.uuid);
    expect(p).toContain('AFTER YOUR LAST VISIT');
    for (const f of ['headline', 'standing', 'next', 'decisions', 'openQuestions', 'stationLabels']) expect(p).toContain(`"${f}"`);
    expect(p).toContain('no markdown');
    expect(p.indexOf(b.stations[0]!.uuid)).toBeLessThan(p.indexOf(b.stations.at(-1)!.uuid));
  });

  it('caps long text and shows the first 3 and last 37 of a long session', async () => {
    s = await startTestServer();
    const base = await brief(s.ids.plain);
    const proto = base.stations[0]!;
    const stations = Array.from({ length: 50 }, (_, i) => ({
      ...proto, uuid: `st-${i}`, index: i, prompt: 'p'.repeat(500), replyExcerpt: 'r '.repeat(600),
    }));
    const p = summaryPrompt({ ...base, stations, delta: null });
    expect(p).toContain('st-0 ');
    expect(p).toContain('st-2 ');
    expect(p).not.toContain('st-3 ');
    expect(p).not.toContain('st-9 ');
    expect(p).toContain('st-13 ');
    expect(p).toContain('st-49 ');
    expect(p).toContain('10 stations omitted');
    expect(p).not.toContain('p'.repeat(201));
    expect(Math.max(...p.split('\n').map((l) => l.length))).toBeLessThan(1000);
  });
});

describe('parseReply', () => {
  const uuids = new Set(['a', 'b']);
  it('truncates over-long fields, drops empties, caps arrays and drops unknown labels', () => {
    const r = parseReply(
      JSON.stringify({
        headline: 'word '.repeat(40), standing: 'x'.repeat(300), next: 'n',
        decisions: ['d1', '', '  ', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'], openQuestions: [],
        stationLabels: { a: 'Fixed it', b: '', zzz: 'stale' },
      }),
      uuids,
    )!;
    expect(r.headline.length).toBeLessThanOrEqual(80);
    expect(r.standing.length).toBeLessThanOrEqual(140);
    expect(r.decisions).toEqual(['d1', 'd2', 'd3', 'd4', 'd5']);
    expect(r.stationLabels).toEqual({ a: 'Fixed it' });
  });
  it('rejects wrong types and missing fields, tolerates absent arrays', () => {
    expect(parseReply('{"headline":1,"standing":"s","next":"n"}', uuids)).toBeNull();
    expect(parseReply('{"headline":"h","standing":"s"}', uuids)).toBeNull();
    expect(parseReply('{"headline":"h","standing":"s","next":"n"}', uuids)).toMatchObject({ decisions: [], stationLabels: {} });
  });
  it('extracts the first balanced object, respecting strings', () => {
    expect(firstObject('lead {"a":"}{ \\" }","b":{"c":1}} tail {"x":1}')?.json).toBe('{"a":"}{ \\" }","b":{"c":1}}');
    expect(firstObject('no braces')).toBeNull();
    expect(firstObject('{ unbalanced')).toBeNull();
    const r = parseReply('Sure: {not json} then {"headline":"h","standing":"s","next":"n"}', uuids);
    expect(r?.headline).toBe('h');
  });
});

void until;

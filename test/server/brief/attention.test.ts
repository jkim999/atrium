import { describe, expect, it } from 'vitest';
import { ATTENTION_RULES, cleanSentence, deriveAttention, type AttentionInput } from '../../../server/brief/attention';
import { buildBrief, type BriefInput } from '../../../server/brief/digest';
import type { Brief, Summary } from '../../../shared/schema';
import { transcript, type TranscriptBuilder } from '../../fixtures/builder';
import { STANDARD_IDS, type StandardName } from '../../fixtures/homes';
import { fromBuilder, loadStandard, useStandardHome } from './helpers';

const homes = useStandardHome();
const NOW = Date.parse('2026-11-02T00:00:00.000Z');

type Over = Partial<Omit<BriefInput, 'chain'>>;

async function briefOf(name: StandardName, over: Over = {}): Promise<Brief> {
  const { chain, unreadable } = await loadStandard(homes(), name);
  return buildBrief({
    sessionId: STANDARD_IDS[name], chain, unreadable, seenUuid: null, live: null,
    pending: null, summary: null, originAtrium: false, ...over,
  });
}

function briefFrom(b: TranscriptBuilder, over: Over = {}): Brief {
  const { chain } = fromBuilder(b);
  return buildBrief({
    sessionId: STANDARD_IDS.plain, chain, unreadable: 0, seenUuid: null, live: null,
    pending: null, summary: null, originAtrium: false, ...over,
  });
}

const derive = (brief: Brief, over: Partial<AttentionInput> = {}) =>
  deriveAttention({ brief, live: 'none', busy: false, now: NOW, ...over });

const summaryFor = (b: Brief): Summary => ({
  headline: 'Headline from summary', standing: 'Standing from summary', next: 'n', decisions: [],
  openQuestions: [], stationLabels: {}, generatedAt: 123, coversThroughUuid: b.stations.at(-1)?.uuid ?? '', model: 'm',
});

describe('deriveAttention — spec §6.2 rows', () => {
  it('rule table follows the spec order', () => {
    expect(ATTENTION_RULES.map((r) => r.attention)).toEqual([
      'needs_you', 'failed', 'working', 'needs_you', 'working', 'needs_you', 'ready', 'quiet',
    ]);
  });

  it('row 1: Atrium-run with pending permission → needs_you "Wants to run"', async () => {
    const pending = { kind: 'permission' as const, text: 'rm -rf build' };
    const brief = await briefOf('plain', { live: { busy: true }, pending, originAtrium: true });
    const out = derive(brief, { live: 'atrium', busy: true });
    expect(out).toMatchObject({ attention: 'needs_you', standingSource: 'pending' });
    expect(out.standing).toBe('Wants to run `rm -rf build`');
  });

  it('row 1: Atrium-run with a pending question → "Asked: …"', async () => {
    const pending = { kind: 'question' as const, text: 'Ship it?' };
    const brief = await briefOf('plain', { live: { busy: true }, pending, originAtrium: true });
    expect(derive(brief, { live: 'atrium', busy: true }).standing).toBe('Asked: Ship it?');
  });

  it('row 2: apiError → failed "Stopped on an error"', async () => {
    const out = derive(await briefOf('apiError'));
    expect(out.attention).toBe('failed');
    expect(out.standingSource).toBe('error');
    expect(out.standing.startsWith('Stopped on an error')).toBe(true);
    expect(out.standing).toContain('rate_limit');
  });

  it('row 3: live+busy → working with the last tool summary', async () => {
    const brief = await briefOf('plain', { live: { busy: true } });
    const out = derive(brief, { live: 'external', busy: true, lastToolSummary: 'npm test' });
    expect(out).toMatchObject({ attention: 'working', standingSource: 'activity', standing: 'Working — npm test' });
    expect(derive(brief, { live: 'atrium', busy: true }).standing).toMatch(/^Working — /);
  });

  it('busy without being live does not count as working', async () => {
    expect(derive(await briefOf('plain'), { live: 'none', busy: true }).attention).toBe('quiet');
  });

  it('row 4: asking, not live → needs_you from the question', async () => {
    const out = derive(await briefOf('asking'));
    expect(out).toMatchObject({ attention: 'needs_you', standingSource: 'question' });
    expect(out.standing).toBe('Asked: Which database should it use?');
  });

  it('hint: live external with a trailing call pending > 30 s → working, may be waiting', () => {
    const b = transcript().human('clean up').say('Removing the build dir.').tool('Bash', { command: 'rm -rf build' });
    const brief = briefFrom(b, { live: { busy: false } });
    const out = derive(brief, {
      live: 'external', busy: false, lastToolPendingSince: NOW - 31_000, lastToolName: 'Bash',
    });
    expect(out.attention).toBe('working');
    expect(out.standing.startsWith('May be waiting for permission in the terminal')).toBe(true);
    expect(out.standing).toContain('Bash');
    const busy = derive(brief, { live: 'external', busy: true, lastToolPendingSince: NOW - 31_000, lastToolName: 'Bash' });
    expect(busy.standing.startsWith('May be waiting for permission in the terminal')).toBe(true);
  });

  it('hint does not fire at 30 s, when not live, or for AskUserQuestion', async () => {
    const b = transcript().human('go').tool('Bash', { command: 'make' });
    const brief = briefFrom(b, { live: { busy: false } });
    expect(derive(brief, { live: 'external', lastToolPendingSince: NOW - 30_000, lastToolName: 'Bash' }).attention)
      .not.toBe('working');
    expect(derive(brief, { live: 'none', lastToolPendingSince: NOW - 60_000, lastToolName: 'Bash' }).attention)
      .not.toBe('working');
    const asking = await briefOf('asking', { live: { busy: false } });
    const out = derive(asking, { live: 'external', lastToolPendingSince: NOW - 60_000, lastToolName: 'AskUserQuestion' });
    expect(out.standingSource).toBe('question');
  });

  it('row 5: Atrium-origin, unseen, last text ends in "?" → inferred; seen → quiet', () => {
    const b = transcript().human('Refactor the parser').say('I split it in two. **Should I** also rename the module?');
    const unseen = derive(briefFrom(b, { originAtrium: true }));
    expect(unseen).toMatchObject({ attention: 'needs_you', standingSource: 'inferred' });
    expect(unseen.standing).toBe('Asked: Should I also rename the module?');
    const last = briefFrom(b, { originAtrium: true }).stations[0]?.uuid ?? null;
    const seen = derive(briefFrom(b, { originAtrium: true, seenUuid: last }));
    expect(seen.attention).toBe('quiet');
  });

  it('row 6: unseen, no question → ready "Finished — label"; summary headline wins', async () => {
    const brief = await briefOf('plain', { originAtrium: true });
    const out = derive(brief);
    expect(out).toMatchObject({ attention: 'ready', standingSource: 'label', standing: 'Finished — Update the util to match' });
    const withSummary = derive({ ...brief, summary: summaryFor(brief) });
    expect(withSummary).toMatchObject({ standing: 'Headline from summary', standingSource: 'summary', standingAt: 123 });
  });

  it('row 6: unseen recap session → ready from the recap', async () => {
    const brief = await briefOf('recap', { originAtrium: true });
    const out = derive(brief);
    expect(out).toMatchObject({ attention: 'ready', standingSource: 'recap', standingAt: brief.recap?.at });
  });

  it('row 7: recap, all seen → quiet from the recap', async () => {
    const out = derive(await briefOf('recap'));
    expect(out).toMatchObject({ attention: 'quiet', standingSource: 'recap' });
    expect(out.standing).toBe('While you were away the outline was drafted and section one expanded.');
  });

  it('row 7: quiet uses summary standing, else last label', async () => {
    const brief = await briefOf('plain');
    expect(derive(brief)).toMatchObject({ attention: 'quiet', standingSource: 'label', standing: 'Update the util to match' });
    expect(derive({ ...brief, summary: summaryFor(brief) }).standing).toBe('Standing from summary');
  });

  it('a recap older than the last station is not used', () => {
    const b = transcript().human('one').say('a').awaySummary('Old recap.').human('two').say('b');
    expect(derive(briefFrom(b))).toMatchObject({ standingSource: 'label', standing: 'two' });
  });

  it('interrupted, all seen → quiet; empty brief → quiet with a fallback', async () => {
    expect(derive(await briefOf('interrupted')).attention).toBe('quiet');
    const empty = derive(briefFrom(transcript()));
    expect(empty.attention).toBe('quiet');
    expect(empty.standing.length).toBeGreaterThan(0);
  });
});

describe('standing sentences are display-safe', () => {
  it('cleanSentence strips control chars and emphasis, collapses, keeps snake_case', () => {
    expect(cleanSentence('  **Bold**\u0007 and _em_ with\n\nsnake_case ~~gone~~ ')).toBe('Bold and em with snake_case gone');
    expect(cleanSentence('Wants to run `rm *.log _tmp_`')).toBe('Wants to run `rm *.log _tmp_`');
    expect(cleanSentence('rtl‮evil\u0085')).toBe('rtlevil');
    expect(cleanSentence('\u001b[2mCompacted\u001b[22m \u001b[38;5;196mred\u001b[0m')).toBe('Compacted red');
  });

  it('standing ≤ 140 chars on long questions and errors', () => {
    const q = `Should I ${'really '.repeat(60)}do it?`;
    const out = derive(briefFrom(transcript().human('go').say(q), { originAtrium: true }));
    expect(out.standingSource).toBe('inferred');
    expect(out.standing.length).toBeLessThanOrEqual(140);
    const pending = { kind: 'permission' as const, text: `echo ${'y'.repeat(500)}` };
    const p = derive(briefFrom(transcript().human('go'), { pending, live: { busy: true } }), { live: 'atrium', busy: true });
    expect(p.standing.length).toBeLessThanOrEqual(140);
  });

  it('inferred uses the last sentence that ends in "?"', () => {
    const b = transcript().human('go').say('Done with step one! Tests pass. Want me to open a PR?');
    expect(derive(briefFrom(b, { originAtrium: true })).standing).toBe('Asked: Want me to open a PR?');
  });
});

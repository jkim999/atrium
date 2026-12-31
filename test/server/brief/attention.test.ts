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
      'needs_you', 'failed', 'working', 'needs_you', 'working', 'needs_you', 'needs_you', 'ready', 'quiet',
    ]);
  });

  it('row 1: Atrium-run with pending permission → needs_you, the hub\'s sentence as given', async () => {
    const pending = { kind: 'permission' as const, text: 'Wants to run `rm -rf build`' };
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

  it('row 3: live+busy → working with what Claude last said in the turn', async () => {
    const brief = await briefOf('plain', { live: { busy: true } });
    const out = derive(brief, { live: 'external', busy: true, lastToolSummary: 'npm test' });
    expect(out).toMatchObject({ attention: 'working', standingSource: 'activity', standing: 'Working — Util updated.' });
    expect(derive(brief, { live: 'atrium', busy: true }).standing).toMatch(/^Working — /);
  });

  it('row 3: before Claude has said anything, the tool call it is on, as code with its * kept', () => {
    const b = transcript();
    b.human('find the tests').tool('Bash', { command: "find . -name '*.test.*'" });
    const brief = briefFrom(b, { live: { busy: true } });
    const out = derive(brief, { live: 'external', busy: true, lastToolSummary: "find . -name '*.test.*'" });
    expect(out.standing).toBe("Working — `find . -name '*.test.*'`");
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
  });

  it('busy + trailing call older than 30 s → plain working sentence, no hint', () => {
    const b = transcript().human('build it').tool('Bash', { command: 'make all' });
    const brief = briefFrom(b, { live: { busy: true } });
    const out = derive(brief, {
      live: 'external', busy: true, lastToolPendingSince: NOW - 120_000, lastToolName: 'Bash', lastToolSummary: 'make all',
    });
    expect(out).toMatchObject({ attention: 'working', standingSource: 'activity', standing: 'Working — `make all`' });
  });

  it('a tool call unanswered in a live terminal is Working from the start; the hint waits 30 s, and never fires when not live or for AskUserQuestion', async () => {
    const b = transcript().human('go').tool('Bash', { command: 'make' });
    const brief = briefFrom(b, { live: { busy: false } });
    expect(derive(brief, { live: 'external', lastToolPendingSince: NOW - 30_000, lastToolName: 'Bash' }))
      .toMatchObject({ attention: 'working', standing: 'Working — `Bash`' });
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
    expect(out).toMatchObject({ attention: 'ready', standingSource: 'label', standing: 'Finished — Util updated.' });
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
    expect(derive(brief)).toMatchObject({ attention: 'quiet', standingSource: 'label', standing: 'Util updated.' });
    expect(derive({ ...brief, summary: summaryFor(brief) }).standing).toBe('Standing from summary');
  });

  it('a recap older than the last station is not used', () => {
    const b = transcript().human('one').say('a').awaySummary('Old recap.').human('two').say('b');
    expect(derive(briefFrom(b))).toMatchObject({ standingSource: 'label', standing: 'b' });
  });

  it('interrupted, all seen → quiet; empty brief → quiet with a fallback', async () => {
    expect(derive(await briefOf('interrupted')).attention).toBe('quiet');
    const empty = derive(briefFrom(transcript()));
    expect(empty.attention).toBe('quiet');
    expect(empty.standing.length).toBeGreaterThan(0);
  });
});

describe('fix round 3: fallback standing is what Claude last said', () => {
  it('first sentence of the reply, after at least 20 characters', () => {
    const b = transcript().human('can give snapshot?')
      .say('Ok. The snapshot is written to disk now. It has three parts.');
    expect(derive(briefFrom(b))).toMatchObject({
      attention: 'quiet', standingSource: 'label', standing: 'Ok. The snapshot is written to disk now.',
    });
    expect(derive(briefFrom(b, { originAtrium: true }))).toMatchObject({
      attention: 'ready', standing: 'Finished — Ok. The snapshot is written to disk now.',
    });
  });

  it('markdown markers removed; a newline-free long reply is capped at 140', () => {
    const b = transcript().human('go').say(`**Done**: ${'word '.repeat(60)}end`);
    const out = derive(briefFrom(b));
    expect(out.standing.startsWith('Done: word')).toBe(true);
    expect(out.standing.length).toBeLessThanOrEqual(140);
  });

  it('newlines in the reply end the first sentence', () => {
    const b = transcript().human('go').say('Here is the current snapshot:\n- parser done\n- tests green');
    expect(derive(briefFrom(b)).standing).toBe('Here is the current snapshot:');
  });

  it('a long reply ending in a question takes the first sentence from its beginning', () => {
    const b = transcript().human('go')
      .say(`The migration plan is ready. ${'More context follows here. '.repeat(40)}Shall I apply it?`);
    const brief = briefFrom(b);
    expect(brief.stations[0]?.replyExcerpt.endsWith('Shall I apply it?')).toBe(true);
    expect(derive(brief)).toMatchObject({ attention: 'quiet', standing: 'The migration plan is ready.' });
    const one = transcript().human('go').say(`${'word '.repeat(150)}and then shall I apply it?`);
    const asked = derive(briefFrom(one, { originAtrium: true }));
    expect(asked.standingSource).toBe('inferred');
    expect(asked.standing).not.toContain(' … ');
    expect(asked.standing.startsWith('Asked: word')).toBe(true);
    expect(asked.standing.length).toBeLessThanOrEqual(140);
  });

  it('no reply text (command station) → the station label', async () => {
    const b = transcript().human('hello').say('Hi there, all good.').command('help', '', 'out');
    expect(derive(briefFrom(b))).toMatchObject({ standingSource: 'label', standing: '/help' });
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

describe('a driver failure the hub reported', () => {
  it('makes the session failed with the hub message, until the hub clears it', async () => {
    const brief = await briefOf('plain', { seenUuid: null });
    const failed = derive(brief, { live: 'atrium', failed: 'Claude Code stopped unexpectedly.' });
    expect(failed).toMatchObject({ attention: 'failed', standingSource: 'error' });
    expect(failed.standing).toBe('Stopped on an error: Claude Code stopped unexpectedly.');
    expect(derive(brief, { live: 'atrium', failed: null }).attention).not.toBe('failed');
  });

  it('a pending permission still outranks it', async () => {
    const brief = await briefOf('plain', { pending: { kind: 'permission', text: 'npm test' } });
    expect(derive(brief, { live: 'atrium', failed: 'boom' }).attention).toBe('needs_you');
  });
});

describe('a summary that says the session waits on the owner', () => {
  const done = () => transcript().human('build it').say('Built on a branch.').human('and review').say('Reviewed; two fixes made.');
  const withNeed = (b: Brief, needsYou: string | undefined, covers = b.stations.at(-1)?.uuid ?? ''): Brief =>
    ({ ...b, summary: { ...summaryFor(b), coversThroughUuid: covers, ...(needsYou !== undefined && { needsYou }) } });
  const at = (b: Brief): number => b.stations.at(-1)?.endedAt ?? NOW;

  it('raises a session the owner has already looked at, with the need as its sentence', () => {
    const b = withNeed(briefFrom(done()), 'Choose: merge the branch, open a PR, or keep it.');
    expect(b.stations.every((s) => s.seen)).toBe(true);
    expect(derive(b, { now: at(b) + 60_000 })).toMatchObject({
      attention: 'needs_you', standing: 'Choose: merge the branch, open a PR, or keep it.', standingSource: 'summary', standingAt: 123,
    });
  });

  it('does not when nothing is needed, the summary is behind, the session is busy, or a week has passed', () => {
    const b = briefFrom(done());
    const now = at(b) + 60_000;
    expect(derive(withNeed(b, undefined), { now }).attention).toBe('quiet');
    expect(derive(withNeed(b, '  '), { now }).attention).toBe('quiet');
    expect(derive(withNeed(b, 'Pick one.', b.stations[0]?.uuid), { now }).attention).toBe('quiet');
    const busy = withNeed(briefFrom(done(), { live: { busy: true } }), 'Pick one.');
    expect(derive(busy, { now, live: 'external', busy: true }).attention).toBe('working');
    expect(derive(withNeed(b, 'Pick one.'), { now: at(b) + 8 * 24 * 60 * 60_000 })).toMatchObject({
      attention: 'quiet', standing: 'Standing from summary',
    });
  });

  it('does not for a turn that was interrupted', () => {
    const cut = briefFrom(transcript().human('a').say('r').human('b').say('partial').interrupt());
    expect(derive(withNeed(cut, 'Pick one.'), { now: at(cut) + 1000 }).attention).toBe('quiet');
  });
});

describe('a turn that was cut short reads as cut short', () => {
  it('interrupted last station → "Interrupted — <what Claude last said>", source label, in quiet and ready', () => {
    const b = transcript().human('take it slow please').say('Working through it carefully now. More to come.').interrupt();
    expect(derive(briefFrom(b))).toEqual({
      attention: 'quiet', standing: 'Interrupted — Working through it carefully now.', standingSource: 'label',
    });
    expect(derive(briefFrom(b, { originAtrium: true }))).toEqual({
      attention: 'ready', standing: 'Interrupted — Working through it carefully now.', standingSource: 'label',
    });
  });

  it('interrupted with no reply → the station label; a summary does not hide the interruption', () => {
    const brief = briefFrom(transcript().human('rebuild the index').interrupt());
    expect(derive(brief).standing).toBe('Interrupted — rebuild the index');
    expect(derive({ ...brief, summary: summaryFor(brief) })).toMatchObject({
      standing: 'Interrupted — rebuild the index', standingSource: 'label',
    });
  });

  it('interrupted does not outrank the rows above it', () => {
    const brief = briefFrom(transcript().human('go').say('On it.').interrupt(), { live: { busy: true } });
    expect(derive(brief, { live: 'atrium', busy: true }).attention).toBe('working');
    expect(derive(brief, { live: 'atrium', failed: 'boom' }).attention).toBe('failed');
  });

  it('not live, chain ends on an unanswered tool call → last station interrupted, "Cut off while waiting to run …"', () => {
    const b = transcript().human('needs permission').say('Running the tests.').tool('Bash', { command: 'npm test' });
    const brief = briefFrom(b);
    expect(brief.stations.at(-1)?.outcome).toBe('interrupted');
    const out = derive(brief, { lastToolPendingSince: NOW - 60_000, lastToolName: 'Bash', lastToolSummary: 'npm test' });
    expect(out).toEqual({ attention: 'quiet', standing: 'Cut off while waiting to run `npm test`', standingSource: 'label' });
    expect(derive(briefFrom(b, { originAtrium: true }), { lastToolName: 'Bash', lastToolSummary: 'npm test' }))
      .toMatchObject({ attention: 'ready', standing: 'Cut off while waiting to run `npm test`' });
  });

  it('a live session with the same trailing call is not cut off', () => {
    const b = transcript().human('go').tool('Bash', { command: 'make' });
    expect(briefFrom(b, { live: { busy: true } }).stations.at(-1)?.outcome).toBe('running');
    expect(briefFrom(b, { live: { busy: false } }).stations.at(-1)?.outcome).toBe('done');
    const out = derive(briefFrom(b, { live: { busy: false } }), { live: 'external', lastToolName: 'Bash', lastToolSummary: 'make' });
    expect(out.standing).not.toMatch(/^Cut off/);
  });

  it('an unanswered AskUserQuestion keeps its needs-you "Asked: …"', async () => {
    const brief = await briefOf('asking');
    expect(brief.stations.at(-1)?.outcome).toBe('waiting');
    expect(derive(brief, { lastToolName: 'AskUserQuestion', lastToolSummary: 'AskUserQuestion' }))
      .toMatchObject({ attention: 'needs_you', standing: 'Asked: Which database should it use?' });
  });
});

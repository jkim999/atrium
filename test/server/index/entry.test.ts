import { describe, expect, it } from 'vitest';
import { buildSession, type EntryInput } from '../../../server/index/entry';
import type { RawEntry } from '../../../server/claude/transcript';
import type { Summary } from '../../../shared/schema';
import { transcript, type TranscriptBuilder } from '../../fixtures/builder';

const NOW = Date.parse('2026-11-02T00:00:00.000Z');
const ID = '00000000-0000-4000-8000-0000000000aa';

function build(b: TranscriptBuilder, over: Partial<EntryInput> = {}) {
  const entries = b.lines(ID).map((line) => JSON.parse(line) as RawEntry);
  const built = buildSession({
    id: ID, slug: '-work-alpha', mtimeMs: NOW, birthtimeMs: NOW, entries, unreadable: 0, seenUuid: null,
    originAtrium: true, live: { live: 'none', busy: false }, pending: null, summary: null,
    pinned: false, archived: false, now: NOW, ...over,
  });
  if (built === null) throw new Error('no session built');
  return built;
}

const summary = (headline: string): Summary => ({
  headline, standing: 's', next: 'n', decisions: [], openQuestions: [], stationLabels: {},
  generatedAt: 1, coversThroughUuid: '', model: 'm',
});

describe('titles', () => {
  const plain = () => transcript().human('give me options').say('Here are three.');

  it('neither a custom nor an AI title: the saved summary headline, else the goal', () => {
    expect(build(plain()).entry.title).toBe('give me options');
    expect(build(plain(), { summary: summary('Choosing a cache for the token service') }).entry.title)
      .toBe('Choosing a cache for the token service');
  });

  it('a blank headline falls back to the goal; a long one is cut on a word', () => {
    expect(build(plain(), { summary: summary('   ') }).entry.title).toBe('give me options');
    const long = build(plain(), { summary: summary(`Deciding ${'between several options '.repeat(6)}`) }).entry.title;
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith('…')).toBe(true);
  });

  it('custom and AI titles still win over the headline', () => {
    const s = summary('Headline');
    expect(build(plain().aiTitle('AI title'), { summary: s }).entry.title).toBe('AI title');
    expect(build(plain().aiTitle('AI title').customTitle('Mine'), { summary: s }).entry.title).toBe('Mine');
  });
});

describe('a turn cut off with a request unanswered', () => {
  const cut = () => transcript().human('needs permission').say('Running the tests.').tool('Bash', { command: 'npm test' });

  it('not live anywhere: interrupted tail, not running, and the standing sentence says what was waiting', () => {
    const { entry, brief } = build(cut(), { seenUuid: null, originAtrium: false });
    expect(brief.stations.at(-1)?.outcome).toBe('interrupted');
    expect(entry.tail.at(-1)?.outcome).toBe('interrupted');
    expect(entry.running).toBeUndefined();
    expect(entry).toMatchObject({ attention: 'quiet', standing: 'Cut off while waiting to run `npm test`', standingSource: 'label' });
  });

  it('held by Atrium and busy: still running', () => {
    const { entry } = build(cut(), { live: { live: 'atrium', busy: true } });
    expect(entry.attention).toBe('working');
    expect(entry.tail.at(-1)?.outcome).toBe('running');
  });
});

describe('a transcript with nothing to return to', () => {
  const input = (b: TranscriptBuilder): EntryInput => ({
    id: ID, slug: '-work-alpha', mtimeMs: NOW, birthtimeMs: NOW, entries: b.lines(ID).map((l) => JSON.parse(l) as RawEntry),
    unreadable: 0, seenUuid: null, originAtrium: false, live: { live: 'none', busy: false }, pending: null, summary: null,
    pinned: false, archived: false, now: NOW,
  });

  it('only local slash commands, and Claude never spoke: not a session', () => {
    expect(buildSession(input(transcript().command('/model', '', 'Set model to opus')))).toBeNull();
  });

  it('a command followed by a prompt, or a command Claude answered, is a session', () => {
    expect(buildSession(input(transcript().command('/model', '', 'ok').human('hello').say('hi')))?.entry.stationCount).toBe(2);
    expect(buildSession(input(transcript().command('/review', '', '').say('Reviewed.')))).not.toBeNull();
  });
});

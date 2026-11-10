import { describe, expect, it } from 'vitest';
import { cleanSentence } from '../../../server/brief/attention';
import { localOutput } from '../../../server/brief/notices';
import { commandPrompt, cutStations } from '../../../server/brief/stations';
import { entriesToTimeline } from '../../../server/brief/timeline';
import type { RawEntry } from '../../../server/claude/transcript';

const SIZE = 500_000;
const BUDGET_MS = 1500; // quadratic behaviour took >10 s; a generous bound keeps this stable under a loaded machine

function userText(uuid: string, text: string, origin?: unknown): RawEntry {
  return {
    type: 'user', uuid, parentUuid: null, timestamp: '2026-11-10T10:00:00.000Z',
    message: { role: 'user', content: text }, ...(origin !== undefined && { origin }),
  } as RawEntry;
}

function timed(fn: () => unknown): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

const fill = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length));

describe('transcript text parsing stays linear on adversarial input', () => {
  it('many unclosed <command-name> openings (500 KB, non-human origin)', () => {
    const entry = userText('11111111-1111-4111-8111-111111111111', fill('<command-name>'), { kind: 'task-notification' });
    expect(timed(() => cutStations([entry]))).toBeLessThan(BUDGET_MS);
    expect(timed(() => entriesToTimeline([entry]))).toBeLessThan(BUDGET_MS);
    expect(timed(() => commandPrompt(entry))).toBeLessThan(BUDGET_MS);
  });

  it('many unclosed <command-args> openings after a closed name', () => {
    const entry = userText('11111111-1111-4111-8111-111111111111', `<command-name>/x</command-name>${fill('<command-args>')}`);
    expect(timed(() => commandPrompt(entry))).toBeLessThan(BUDGET_MS);
    expect(commandPrompt(entry)).toBe('/x');
  });

  it('many unclosed <local-command-stdout> openings', () => {
    const entry = userText('22222222-2222-4222-8222-222222222222', fill('<local-command-stdout>'));
    expect(timed(() => localOutput(entry))).toBeLessThan(BUDGET_MS);
    const sys = { type: 'system', subtype: 'local_command', uuid: 'u', content: fill('<local-command-stderr>') } as RawEntry;
    expect(timed(() => localOutput(sys))).toBeLessThan(BUDGET_MS);
  });

  it('cleanSentence on long runs of markup characters', () => {
    for (const unit of ['`', '_', 'a_', '* ', ' 1', '. ', '\u001b]', '\u001b[']) {
      expect(timed(() => cleanSentence(fill(unit)))).toBeLessThan(BUDGET_MS);
    }
  });

  it('still reads well-formed tags', () => {
    const entry = userText('33333333-3333-4333-8333-333333333333', '<command-message>c</command-message>\n<command-name>/compact</command-name>\n<command-args> now </command-args>');
    expect(commandPrompt(entry)).toBe('/compact now');
    const out = userText('44444444-4444-4444-8444-444444444444', 'x<local-command-stderr>oops</local-command-stdout>y');
    expect(localOutput(out)).toBe('oops');
  });
});

import { describe, expect, it } from 'vitest';
import { makeEntry } from '../test-fixtures';
import { VERBS, elapsed, modelName, tokens, verbFor, visibleStep, workingParts } from './working';
import type { TimelineItem } from '@shared/schema';

const user = (id: string, at: number): TimelineItem =>
  ({ type: 'user', id, stationUuid: id, at, text: 'Go', kind: 'prompt' });
const tool = (id: string, stationUuid: string, status: 'running' | 'ok', name = 'Bash'): TimelineItem =>
  ({ type: 'tool', id, stationUuid, at: 1, name, summary: name, input: {}, status, ...(status === 'ok' && { result: '' }) });

describe('working line text', () => {
  it('formats time, tokens and model names', () => {
    expect([0, 8_000, 124_000, 4_320_000].map(elapsed)).toEqual(['0s', '8s', '2m 04s', '1h 12m']);
    expect([312, 1000, 4240, 99_960, 128_400].map(tokens)).toEqual(['312 tokens', '1k tokens', '4.2k tokens', '100k tokens', '128k tokens']);
    expect(['claude-opus-5-6', 'claude-haiku-5-5-20261001', 'claude-opus-5', 'claude-fake-1', 'gpt-x'].map(modelName))
      .toEqual(['Opus 5.6', 'Haiku 5.5', 'Opus 5', 'Fake 1', 'gpt-x']);
  });

  it('keeps one verb for a whole turn', () => {
    expect(verbFor('turn-a')).toBe(verbFor('turn-a'));
    expect(VERBS).toContain(verbFor('turn-b'));
  });

  it('names the step the timeline shows, and nothing for a call left over from an earlier turn', () => {
    const writing: TimelineItem = { type: 'assistant_text', id: 't', stationUuid: 'a', at: 2, text: 'x', streaming: true };
    expect(visibleStep([user('a', 1), writing])).toBe('writing');
    expect(visibleStep([user('a', 1), tool('1', 'a', 'running')])).toBe('running Bash');
    expect(visibleStep([user('a', 1), tool('1', 'a', 'running', 'mcp__atrium__draw_plan')])).toBe('running draw_plan');
    expect(visibleStep([tool('1', 'a', 'running'), user('b', 1), tool('2', 'b', 'ok')])).toBeNull();
  });

  it('a terminal session is told from the index alone: its loaded timeline does not move', () => {
    const entry = makeEntry({ live: 'external', effort: 'high', running: { startedAt: 0, toolCalls: 1, outputTokens: 900, tool: 'Read' } });
    expect(workingParts({ entry, activity: null, step: 'running Bash', now: 65_000 })).toEqual(['1m 05s', '900 tokens', 'running Read']);
    const between = { ...entry, running: { startedAt: 0, toolCalls: 1 } };
    expect(workingParts({ entry: between, activity: null, step: 'running Bash', now: 65_000 })).toEqual(['1m 05s', 'high effort']);
  });

  it('a session Atrium runs goes by the stream, not by an index still on the turn before', () => {
    const entry = makeEntry({ live: 'atrium', effort: 'high', running: { startedAt: 0, toolCalls: 1, outputTokens: 900 } });
    const activity = { startedAt: 60_000, thinking: false, outputTokens: 0 };
    expect(workingParts({ entry, activity, step: null, now: 65_000 })).toEqual(['5s', 'high effort']);
    expect(workingParts({ entry, activity: { ...activity, thinking: true, outputTokens: 1500 }, step: null, now: 65_000 }))
      .toEqual(['5s', '1.5k tokens', 'thinking with high effort']);
    expect(workingParts({ entry, activity, step: 'running Bash', now: 65_000 }).at(-1)).toBe('running Bash');
  });
});

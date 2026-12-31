import { describe, expect, it } from 'vitest';
import {
  BackgroundSummaries, PER_SWEEP, RECENT_MS, SETTLE_MS, wantsSummary,
} from '../../../server/brief/background-summaries';
import type { SessionEntry, Summary } from '../../../shared/schema';

const NOW = 1_800_000_000_000;

const entry = (over: Partial<SessionEntry> = {}): SessionEntry => ({
  id: 'a', title: 'T', cwd: '/w', project: 'w', createdAt: 0, updatedAt: NOW - SETTLE_MS - 1, sortAt: 0, origin: 'terminal',
  live: 'none', attention: 'quiet', standing: 's', standingSource: 'label', stationCount: 2, unseenStations: 0,
  tail: [
    { uuid: 'u1', index: 0, outcome: 'done', seen: true, kind: 'prompt' },
    { uuid: 'u2', index: 1, outcome: 'done', seen: true, kind: 'prompt' },
  ],
  pinned: false, archived: false, ...over,
});

const summary = (coversThroughUuid: string): Summary => ({
  headline: 'h', standing: 's', next: 'n', decisions: [], openQuestions: [], stationLabels: {},
  generatedAt: 1, coversThroughUuid, model: 'm',
});

describe('wantsSummary', () => {
  it('wants one for a still, recent session whose last turn has no summary', () => {
    expect(wantsSummary(entry(), null, NOW)).toBe(true);
    expect(wantsSummary(entry(), summary('u1'), NOW)).toBe(true);
    expect(wantsSummary(entry(), summary('u2'), NOW)).toBe(false);
  });

  it('measures against the last finished turn, not one still running or waiting', () => {
    const e = entry({ tail: [{ uuid: 'u1', index: 0, outcome: 'done', seen: true, kind: 'prompt' }, { uuid: 'u2', index: 1, outcome: 'waiting', seen: true, kind: 'prompt' }] });
    expect(wantsSummary(e, summary('u1'), NOW)).toBe(false);
  });

  it('leaves alone batch runs, archived, one-turn, working, just-active and old sessions', () => {
    expect(wantsSummary(entry({ origin: 'programmatic' }), null, NOW)).toBe(false);
    expect(wantsSummary(entry({ archived: true }), null, NOW)).toBe(false);
    expect(wantsSummary(entry({ stationCount: 1 }), null, NOW)).toBe(false);
    expect(wantsSummary(entry({ attention: 'working' }), null, NOW)).toBe(false);
    expect(wantsSummary(entry({ running: { startedAt: NOW, toolCalls: 0 } }), null, NOW)).toBe(false);
    expect(wantsSummary(entry({ updatedAt: NOW - SETTLE_MS + 1000 }), null, NOW)).toBe(false);
    expect(wantsSummary(entry({ updatedAt: NOW - RECENT_MS - 1000 }), null, NOW)).toBe(false);
  });
});

describe('BackgroundSummaries.sweep', () => {
  function rig(entries: SessionEntry[], autoSummary = true, summaries: Record<string, Summary> = {}) {
    const requested: string[] = [];
    const bg = new BackgroundSummaries({
      index: { list: () => [...entries] },
      state: { settings: { autoSummary }, summaryOf: async (id) => summaries[id] ?? null },
      summarizer: { request: async (id) => void requested.push(id) },
      now: () => NOW,
    });
    return { bg, requested };
  }

  it('requests the uncovered sessions, most recent first, a few per sweep, never as explicit', async () => {
    const many = Array.from({ length: PER_SWEEP + 2 }, (_, i) => entry({ id: `s${i}`, updatedAt: NOW - SETTLE_MS - 1000 * (i + 1) }));
    const { bg, requested } = rig([...many].reverse(), true, { s1: summary('u2') });
    expect(await bg.sweep()).toEqual(['s0', 's2', 's3', 's4']);
    expect(requested).toEqual(['s0', 's2', 's3', 's4']);
  });

  it('does nothing when automatic summaries are off', async () => {
    const { bg, requested } = rig([entry()], false);
    expect(await bg.sweep()).toEqual([]);
    expect(requested).toEqual([]);
  });
});

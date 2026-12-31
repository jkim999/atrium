import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Summary } from '../../../shared/schema';
import { SimulState, type StateChange } from '../../../server/store/state';

const ID = '11111111-1111-4111-8111-111111111111';
const summary: Summary = {
  headline: 'h', standing: 's', next: 'n', decisions: [], openQuestions: [],
  stationLabels: {}, generatedAt: 1, coversThroughUuid: 'u', model: 'm',
};
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'simul-state-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

async function fresh(): Promise<SimulState> {
  const s = new SimulState(home);
  await s.load();
  return s;
}

describe('SimulState', () => {
  it('reads a state file written while Simul was called Atrium', async () => {
    writeFileSync(join(home, 'state.json'), JSON.stringify({ since: 1, atriumSessions: [ID], pins: [ID] }));
    const s = await fresh();
    expect(s.isSimulSession(ID)).toBe(true);
    expect(s.isPinned(ID)).toBe(true);
    expect(JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))).toMatchObject({ simulSessions: [ID] });
  });

  it('has defaults', async () => {
    const s = await fresh();
    expect(s.settings).toEqual({ autoSummary: true, builds: true });
    expect(s.seenOf(ID)).toBeNull();
    expect(s.isSimulSession(ID)).toBe(false);
    expect(await s.summaryOf(ID)).toBeNull();
  });

  it('persists seen marks, pins, archive, simul ids and settings across a reload', async () => {
    const s = await fresh();
    const mark = await s.markSeen(ID, 'u1', 42);
    expect(mark).toEqual({ at: 42, stationUuid: 'u1' });
    await s.setPinned(ID, true);
    await s.setArchived(ID, true);
    await s.addSimulSession(ID);
    await s.setSettings({ autoSummary: false });
    const again = await fresh();
    expect(again.seenOf(ID)).toEqual({ at: 42, stationUuid: 'u1' });
    expect(again.isPinned(ID)).toBe(true);
    expect(again.isArchived(ID)).toBe(true);
    expect(again.isSimulSession(ID)).toBe(true);
    expect(again.settings.autoSummary).toBe(false);
  });

  it('markSeen(id, null) clears the mark; pin and archive toggle off', async () => {
    const s = await fresh();
    await s.markSeen(ID, 'u1');
    expect(await s.markSeen(ID, null)).toBeNull();
    expect(s.seenOf(ID)).toBeNull();
    await s.setPinned(ID, true);
    expect(await s.setPinned(ID, false)).toBe(false);
    expect(s.isPinned(ID)).toBe(false);
  });

  it('notes when it first kept watch, once, and keeps that across reloads', async () => {
    vi.useFakeTimers({ now: 5_000 });
    try {
      const s = await fresh();
      expect(s.watchingSince).toBe(5_000);
      vi.setSystemTime(9_000);
      expect((await fresh()).watchingSince).toBe(5_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a state file from before the watch start was kept gets one on load, and keeps its marks', async () => {
    writeFileSync(join(home, 'state.json'), JSON.stringify({ seen: { [ID]: { at: 1, stationUuid: 'u1' } } }));
    const s = await fresh();
    expect(s.watchingSince).toBeGreaterThan(0);
    expect(s.seenOf(ID)).toEqual({ at: 1, stationUuid: 'u1' });
    expect(JSON.parse(readFileSync(join(home, 'state.json'), 'utf8')).since).toBe(s.watchingSince);
  });

  it('marking unseen is remembered until the session is next marked seen', async () => {
    const s = await fresh();
    expect(s.isMarkedUnseen(ID)).toBe(false);
    await s.markSeen(ID, null);
    expect(s.isMarkedUnseen(ID)).toBe(true);
    expect((await fresh()).isMarkedUnseen(ID)).toBe(true);
    await s.markSeen(ID, 'u1');
    expect(s.isMarkedUnseen(ID)).toBe(false);
  });

  it('addSimulSession is idempotent', async () => {
    const s = await fresh();
    await s.addSimulSession(ID);
    await s.addSimulSession(ID);
    expect(JSON.parse(readFileSync(join(home, 'state.json'), 'utf8')).simulSessions).toEqual([ID]);
  });

  it('emits changed with the kind and id', async () => {
    const s = await fresh();
    const seen: StateChange[] = [];
    s.on('changed', (c: StateChange) => seen.push(c));
    await s.markSeen(ID, 'u');
    await s.setPinned(ID, true);
    await s.saveSummary(ID, summary);
    expect(seen).toEqual([{ kind: 'seen', id: ID }, { kind: 'pin', id: ID }, { kind: 'summary', id: ID }]);
  });

  it('saves and reloads a summary, and rejects a bad id', async () => {
    const s = await fresh();
    await s.saveSummary(ID, summary);
    expect(await (await fresh()).summaryOf(ID)).toEqual(summary);
    expect(await s.summaryOf('../etc')).toBeNull();
    await expect(s.saveSummary('../etc', summary)).rejects.toThrow();
  });

  it('treats a corrupt state file as empty and keeps a copy', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    writeFileSync(join(home, 'state.json'), '[1,2');
    const s = await fresh();
    expect(s.isSimulSession(ID)).toBe(false);
    vi.restoreAllMocks();
  });
});

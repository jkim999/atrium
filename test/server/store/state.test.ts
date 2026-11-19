import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Summary } from '../../../shared/schema';
import { AtriumState, type StateChange } from '../../../server/store/state';

const ID = '11111111-1111-4111-8111-111111111111';
const summary: Summary = {
  headline: 'h', standing: 's', next: 'n', decisions: [], openQuestions: [],
  stationLabels: {}, generatedAt: 1, coversThroughUuid: 'u', model: 'm',
};
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'atrium-state-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

async function fresh(): Promise<AtriumState> {
  const s = new AtriumState(home);
  await s.load();
  return s;
}

describe('AtriumState', () => {
  it('has defaults', async () => {
    const s = await fresh();
    expect(s.settings).toEqual({ autoSummary: true, builds: true });
    expect(s.seenOf(ID)).toBeNull();
    expect(s.isAtriumSession(ID)).toBe(false);
    expect(await s.summaryOf(ID)).toBeNull();
  });

  it('persists seen marks, pins, archive, atrium ids and settings across a reload', async () => {
    const s = await fresh();
    const mark = await s.markSeen(ID, 'u1', 42);
    expect(mark).toEqual({ at: 42, stationUuid: 'u1' });
    await s.setPinned(ID, true);
    await s.setArchived(ID, true);
    await s.addAtriumSession(ID);
    await s.setSettings({ autoSummary: false });
    const again = await fresh();
    expect(again.seenOf(ID)).toEqual({ at: 42, stationUuid: 'u1' });
    expect(again.isPinned(ID)).toBe(true);
    expect(again.isArchived(ID)).toBe(true);
    expect(again.isAtriumSession(ID)).toBe(true);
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

  it('addAtriumSession is idempotent', async () => {
    const s = await fresh();
    await s.addAtriumSession(ID);
    await s.addAtriumSession(ID);
    expect(JSON.parse(readFileSync(join(home, 'state.json'), 'utf8')).atriumSessions).toEqual([ID]);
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
    expect(s.isAtriumSession(ID)).toBe(false);
    vi.restoreAllMocks();
  });
});

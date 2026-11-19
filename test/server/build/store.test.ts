import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as files from '../../../server/store/files';
import { BuildStore, STOPPED_REVIEW, type BuildChange } from '../../../server/build/store';
import { S1, S2, brief, finding, review } from './fixtures';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'atrium-builds-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

async function open(): Promise<BuildStore> {
  const store = new BuildStore(home, () => 100);
  await store.load();
  return store;
}
const input = { title: 'Rate limits', cwd: '/repo', baseRef: null, sessionId: S1 };

describe('BuildStore', () => {
  it('keeps a build across a reload', async () => {
    const store = await open();
    const made = await store.create(input);
    await store.patch(made.id, { title: 'Limits', phaseOverrides: { plan: 'skipped' }, closed: true });
    const again = await open();
    expect(again.list()).toHaveLength(1);
    expect(again.get(made.id)).toMatchObject({ title: 'Limits', phaseOverrides: { plan: 'skipped' }, closedAt: 100 });
    expect(again.buildOf(S1)?.id).toBe(made.id);
    await again.patch(made.id, { closed: false });
    expect(again.get(made.id)?.closedAt).toBeNull();
  });

  it('keeps a session in one build only', async () => {
    const store = await open();
    const a = await store.create(input);
    const b = await store.create({ ...input, sessionId: S2 });
    expect(() => store.create(input)).toThrow(/already in a build/);
    expect(() => store.setMember(b.id, S1, true)).toThrow(/another build/);
    await store.setMember(a.id, S1, false);
    await store.setMember(b.id, S1, true);
    expect(store.get(b.id)?.sessionIds).toEqual([S2, S1]);
    expect(store.buildOf(S1)?.id).toBe(b.id);
  });

  it('records evidence once and says so once', async () => {
    const store = await open();
    const made = await store.create(input);
    const changes: BuildChange[] = [];
    store.on('changed', (c: BuildChange) => changes.push(c));
    const b = brief([{ uuid: 'u1', at: 1, files: ['/repo/docs/specs/a.md'] }]);
    await store.observe(S1, b);
    await store.observe(S1, b);
    await store.observe(S2, b);
    expect(changes).toHaveLength(1);
    expect(store.view(made.id)?.active).toBe('spec');
    expect(store.get(made.id)?.specPath).toBe('docs/specs/a.md');
  });

  it('fails a review that was running when Atrium stopped', async () => {
    const store = await open();
    const made = await store.create(input);
    await store.saveReview(review({ buildId: made.id, status: 'running', endedAt: undefined }));
    expect(store.running(made.id)).not.toBeNull();
    const again = await open();
    expect(again.running(made.id)).toBeNull();
    expect(again.reviewsOf(made.id)[0]).toMatchObject({ status: 'failed', error: STOPPED_REVIEW });
    expect((await open()).reviewsOf(made.id)[0]?.status).toBe('failed');
  });

  it('keeps findings as they are triaged, and counts the open ones', async () => {
    const store = await open();
    const made = await store.create(input);
    const r = await store.saveReview(review({ buildId: made.id, findings: [finding('f1'), finding('f2'), finding('f3')] }));
    expect(store.entryView(made.id)).toMatchObject({ openFindings: 3, active: 'review', reviewing: false });
    await store.patchFindings(made.id, r.id, ['f1', 'f2'], { state: 'sent', sentTo: S1, sentAt: 5 });
    const again = await open();
    expect(again.view(made.id)?.openFindings).toBe(1);
    expect(again.review(made.id, r.id)?.findings.map((f) => f.state)).toEqual(['sent', 'sent', 'open']);
    expect(again.view(made.id)?.implementingSessionId).toBe(S1);
  });

  it('keeps every change when several are made at once', async () => {
    const store = await open();
    const made = await store.create(input);
    const r = await store.saveReview(review({ buildId: made.id, findings: [finding('f1'), finding('f2'), finding('f3')] }));
    await Promise.all([
      store.patchFindings(made.id, r.id, ['f1'], { state: 'dismissed' }),
      store.patchFindings(made.id, r.id, ['f2'], { state: 'dismissed' }),
      store.patch(made.id, { title: 'A' }),
      store.patch(made.id, { specPath: 'SPEC.md' }),
    ]);
    const again = await open();
    expect(again.review(made.id, r.id)?.findings.map((f) => f.state)).toEqual(['dismissed', 'dismissed', 'open']);
    expect(again.get(made.id)).toMatchObject({ title: 'A', specPath: 'SPEC.md' });
  });

  it('forgets a change that could not be written', async () => {
    const store = await open();
    const made = await store.create(input);
    const write = vi.spyOn(files, 'writeJsonAtomic').mockRejectedValue(new Error('ENOSPC'));
    await expect(store.patch(made.id, { title: 'Unsaved' })).rejects.toThrow('ENOSPC');
    await expect(store.saveReview(review({ buildId: made.id, status: 'running' }))).rejects.toThrow('ENOSPC');
    write.mockRestore();
    expect(store.get(made.id)?.title).toBe('Rate limits');
    expect(store.running(made.id)).toBeNull();
  });

  it('removes a build with its reviews and names its members', async () => {
    const store = await open();
    const made = await store.create(input);
    await store.saveReview(review({ buildId: made.id }));
    const changes: BuildChange[] = [];
    store.on('changed', (c: BuildChange) => changes.push(c));
    await store.remove(made.id);
    expect(changes).toEqual([{ kind: 'removed', buildId: made.id, sessionIds: [S1] }]);
    expect((await open()).list()).toEqual([]);
  });

  it('refuses an id that is not one before touching the disk', async () => {
    const store = await open();
    expect(() => store.patch('../../etc', {})).toThrow(/not found/i);
    await expect(store.saveReview(review({ buildId: '../x' }))).rejects.toThrow();
  });
});

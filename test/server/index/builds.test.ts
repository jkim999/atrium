import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BuildStore } from '../../../server/build/store';
import { SessionIndex } from '../../../server/index/session-index';
import { AtriumState } from '../../../server/store/state';
import { transcript, type TranscriptBuilder } from '../../fixtures/builder';
import { makeHomes, type Homes } from '../../fixtures/homes';
import { finding, review } from '../build/fixtures';

const ID_A = 'abcdef01-0000-4000-8000-00000000000a';
const ID_B = 'abcdef01-0000-4000-8000-00000000000b';
const CWD = '/home/dev/harbor';
const ALL = { programmatic: true, archived: true };

let homes: Homes;
let state: AtriumState;
let builds: BuildStore;
let index: SessionIndex;

const edit = (b: TranscriptBuilder, file: string): TranscriptBuilder =>
  b.tool('Edit', { file_path: `${CWD}/${file}`, old_string: 'a', new_string: 'b' }, 'Updated');
const session = (): TranscriptBuilder => transcript({ cwd: CWD, start: new Date(Date.now() - 3_600_000).toISOString() });

async function until<T>(probe: () => T | undefined | false | null): Promise<T> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const v = probe();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('condition not met within 2s');
    await new Promise((r) => setTimeout(r, 20));
  }
}
const entry = (id: string) => index.get(id);

beforeEach(async () => {
  homes = makeHomes();
  vi.stubEnv('ATRIUM_CLAUDE_HOME', homes.claudeHome);
  vi.stubEnv('ATRIUM_HOME', homes.atriumHome);
  mkdirSync(join(homes.claudeHome, 'sessions'), { recursive: true });
  state = new AtriumState(homes.atriumHome);
  await state.load();
  builds = new BuildStore(homes.atriumHome);
  await builds.load();
  index = new SessionIndex({ claudeHome: homes.claudeHome }, state, { registryPollMs: 500, builds });
  const a = session().human('Design the limiter');
  edit(a, 'docs/specs/limiter-design.md').say('Spec written.');
  a.human('Build it');
  edit(a, 'src/limiter.ts').say('Built.');
  a.write(homes.claudeHome, ID_A);
  session().human('Check the docs').say('Docs look fine.').write(homes.claudeHome, ID_B);
  await index.start();
});
afterEach(async () => {
  await index.stop();
  vi.unstubAllEnvs();
  homes.cleanup();
});

async function tracked(): Promise<string> {
  const build = await builds.create({ title: 'Limiter', cwd: CWD, baseRef: null, sessionId: ID_A });
  await builds.setMember(build.id, ID_B, true);
  await until(() => entry(ID_A)?.build?.active === 'implement' && entry(ID_B)?.build !== undefined);
  return build.id;
}

describe('builds in the session index', () => {
  it('leaves a session that is in no build as it was', () => {
    expect(entry(ID_A)?.build).toBeUndefined();
  });

  it('puts the build on its members and records what their transcripts show', async () => {
    const id = await tracked();
    expect(entry(ID_A)?.build).toMatchObject({
      id, title: 'Limiter', openFindings: 0, reviewing: false, closed: false,
      phases: { explore: 'done', spec: 'done', plan: 'skipped', implement: 'active', review: 'ahead' },
    });
    expect(entry(ID_B)?.build?.active).toBe('implement');
    expect(builds.get(id)).toMatchObject({ specPath: 'docs/specs/limiter-design.md', lastEditBy: { sessionId: ID_A } });
  });

  it('raises the implementing session, and only it, while findings wait', async () => {
    const id = await tracked();
    const before = entry(ID_A)?.attention;
    const r = await builds.saveReview(review({ buildId: id, findings: [finding('f1', { severity: 'blocker' }), finding('f2')] }));
    await until(() => entry(ID_A)?.attention === 'needs_you');
    expect(entry(ID_A)).toMatchObject({ standing: 'Codex review: 1 blocker, 1 major to triage', standingSource: 'review' });
    expect(entry(ID_A)?.build).toMatchObject({ openFindings: 2, active: 'review' });
    expect(entry(ID_B)?.attention).not.toBe('needs_you');
    expect(entry(ID_B)?.build?.openFindings).toBe(2);
    await builds.patchFindings(id, r.id, ['f1'], { state: 'sent' });
    await builds.patchFindings(id, r.id, ['f2'], { state: 'dismissed' });
    await until(() => entry(ID_A)?.attention === before);
    expect(entry(ID_A)?.build).toMatchObject({ openFindings: 0, active: null });
  });

  it('moves the findings to another member when the implementing session leaves or is deleted', async () => {
    const id = await tracked();
    await builds.saveReview(review({ buildId: id, findings: [finding('f1')] }));
    await until(() => entry(ID_A)?.attention === 'needs_you');
    await builds.setMember(id, ID_A, false);
    await until(() => entry(ID_B)?.attention === 'needs_you' && entry(ID_A)?.build === undefined);
    expect(entry(ID_A)?.attention).not.toBe('needs_you');

    await builds.setMember(id, ID_A, true);
    await builds.patch(id, {});
    await until(() => entry(ID_A)?.attention === 'needs_you' && entry(ID_B)?.attention !== 'needs_you');
    const file = index.list(ALL).find((e) => e.id === ID_A);
    expect(file).toBeDefined();
    rmSync(join(homes.claudeHome, 'projects'), { recursive: true, force: true });
    mkdirSync(join(homes.claudeHome, 'projects'), { recursive: true });
    session().human('Check the docs').say('Docs look fine.').write(homes.claudeHome, ID_B);
    await index.refresh(ID_A);
    await until(() => entry(ID_A) === null && entry(ID_B)?.attention === 'needs_you');
  });

  it('survives a build whose only member is gone', async () => {
    const build = await builds.create({ title: 'Solo', cwd: CWD, baseRef: null, sessionId: ID_A });
    await until(() => entry(ID_A)?.build !== undefined);
    await builds.saveReview(review({ buildId: build.id, findings: [finding('f1')] }));
    rmSync(join(homes.claudeHome, 'projects'), { recursive: true, force: true });
    await index.refresh(ID_A);
    await until(() => entry(ID_A) === null);
    expect(builds.view(build.id, (s) => index.get(s) !== null)?.implementingSessionId).toBeNull();
  });

  it('shows no build and raises nothing while builds are switched off', async () => {
    const id = await tracked();
    await builds.saveReview(review({ buildId: id, findings: [finding('f1')] }));
    await until(() => entry(ID_A)?.attention === 'needs_you');
    await state.setSettings({ builds: false });
    await until(() => entry(ID_A)?.build === undefined && entry(ID_B)?.build === undefined);
    expect(entry(ID_A)?.attention).not.toBe('needs_you');
    await state.setSettings({ builds: true });
    await until(() => entry(ID_A)?.attention === 'needs_you');
    expect(builds.get(id)).not.toBeNull();
  });

  it('does not show a closed build as needing the owner', async () => {
    const id = await tracked();
    await builds.saveReview(review({ buildId: id, findings: [finding('f1')] }));
    await until(() => entry(ID_A)?.attention === 'needs_you');
    await builds.patch(id, { closed: true });
    await until(() => entry(ID_A)?.build?.closed === true && entry(ID_A)?.attention !== 'needs_you');
  });
});

/**
 * A synthetic Claude home (and Atrium home) for `npm run demo` and the end-to-end tests:
 * the standard fixture sessions plus four richer invented ones that make the Network look
 * like a working day. Everything here is invented; nothing comes from a real transcript.
 *
 *   tsx scripts/demo-home.ts            -> creates a temp root, prints its path
 *   tsx scripts/demo-home.ts <root>     -> writes into <root> (created if missing)
 *
 * The root holds `claude/` (use as ATRIUM_CLAUDE_HOME) and `atrium/` (use as ATRIUM_HOME).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hashChange } from '../server/build/git';
import { sampleReview } from '../server/review/fake-reviewer';
import { BuildSchema, ReviewSchema, type Build, type Review } from '../shared/schema';
import { transcript, type TranscriptBuilder } from '../test/fixtures/builder';
import { standardHome } from '../test/fixtures/homes';

export const DEMO_IDS = {
  question: 'd0000001-0000-4000-8000-00000000000a',
  failed: 'd0000002-0000-4000-8000-00000000000b',
  unseen: 'd0000003-0000-4000-8000-00000000000c',
  quiet: 'd0000004-0000-4000-8000-00000000000d',
  build: 'd0000005-0000-4000-8000-00000000000e',
} as const;

export const DEMO_BUILD_ID = 'b0000005-0000-4000-8000-00000000000e';
const DEMO_REVIEW_ID = 'c0000005-0000-4000-8000-00000000000e';

export const DEMO_TITLES = {
  question: 'Rate limits for the public API',
  failed: 'Nightly ledger import',
  unseen: 'Rework the docs navigation',
  quiet: 'Tune the forecast model features',
  build: 'Retry-After on rate-limited replies',
} as const;

const MINUTE = 60_000;
const ago = (minutes: number, now: number): string => new Date(now - minutes * MINUTE).toISOString();
const edit = (b: TranscriptBuilder, file: string): TranscriptBuilder =>
  b.tool('Edit', { file_path: file, old_string: 'before', new_string: 'after' }, `Updated ${file}`);

function question(now: number, title: string = DEMO_TITLES.question): TranscriptBuilder {
  const b = transcript({ cwd: '/home/dev/harbor-api', branch: 'rate-limits', start: ago(25, now) }).customTitle(title);
  b.human('Add rate limiting to the public endpoints').say('Looking at how requests reach the handlers.');
  b.tool('Read', { file_path: 'src/server/routes.ts' }, 'route table').tool('Grep', { pattern: 'router.use' }, '3 matches');
  b.say('The middleware chain is in one place, so a limiter can sit in front of every public route.');
  b.human('Sketch the limiter first, no wiring yet');
  edit(b, 'src/server/limiter.ts').say('The limiter is sketched with a token bucket per caller.');
  return b.tool('AskUserQuestion', {
    questions: [{
      question: 'Should limits apply per API key or per IP address?', header: 'Limit key', multiSelect: false,
      options: [
        { label: 'Per API key', description: 'Fair across shared networks' },
        { label: 'Per IP address', description: 'Covers anonymous traffic too' },
      ],
    }],
  });
}

function failed(now: number): TranscriptBuilder {
  const b = transcript({ cwd: '/home/dev/ledger-sync', start: ago(70, now) }).customTitle(DEMO_TITLES.failed);
  b.human('Find out why last night\'s import skipped two accounts').say('Reading the import log first.');
  b.tool('Bash', { command: 'tail -n 200 logs/import.log', description: 'Read the import log' }, 'two accounts skipped: currency missing');
  b.say('Both skipped accounts have no currency set.');
  b.human('Backfill the currency from the account profile and rerun the import');
  edit(b, 'src/import/accounts.ts');
  b.tool('Bash', { command: 'npm run import -- --since yesterday', description: 'Rerun the import' });
  return b.apiError('overloaded: the service is busy, try again shortly');
}

function unseen(now: number): TranscriptBuilder {
  const b = transcript({ cwd: '/home/dev/lantern-docs', branch: 'nav-rework', start: ago(140, now) }).customTitle(DEMO_TITLES.unseen);
  b.human('Map the current docs navigation').tool('Glob', { pattern: 'docs/**/*.md' }, '42 files').say('The navigation has 42 pages in 6 sections.');
  b.human('Group the guides by task instead of by feature');
  edit(b, 'docs/_nav.yml').say('Guides are now grouped by task: set up, build, ship, operate.');
  b.human('Move the API reference under its own top-level entry');
  edit(b, 'docs/_nav.yml');
  edit(b, 'docs/reference/index.md').say('The API reference has its own entry with an index page.');
  b.human('Fix the links the move broke');
  b.tool('Bash', { command: 'npm run check-links', description: 'Check links' }, '7 broken links');
  edit(b, 'docs/guides/deploy.md');
  edit(b, 'docs/guides/observe.md');
  b.tool('Bash', { command: 'npm run check-links', description: 'Check links' }, '0 broken links').say('All seven broken links are fixed.');
  b.human('Add a short note at the top of the changelog about the new layout');
  edit(b, 'CHANGELOG.md');
  return b.say('The changelog now opens with a note about the new layout.');
}

const QUIET_STEPS = [
  ['List the features the forecast model uses today', 'There are 31 features; 9 are derived from the calendar.'],
  ['Drop the features with near-zero importance', 'Five features were removed.'],
  ['Retrain on the last two years', 'Retrained; validation error is 4% lower.'],
  ['Add a holiday indicator', 'Added a holiday flag for the three regions.'],
  ['Retrain and compare', 'Error is down another 1.5%.'],
  ['Try a weekly seasonality term', 'Weekly seasonality helps the retail series only.'],
  ['Keep it for retail only', 'Seasonality is now per series family.'],
  ['Check the effect on the long horizon', 'Long-horizon error is flat.'],
  ['Plot residuals by region', 'Residuals are even except in the north region.'],
  ['Look into the north region', 'The north region has a missing month of data.'],
  ['Impute the missing month', 'Imputed with the seasonal mean.'],
  ['Retrain once more', 'Final validation error is 6% below the starting point.'],
  ['Write the results into the notebook', 'The notebook has a results section with the three plots.'],
  ['Open a draft pull request', 'Draft pull request opened with the notebook and the feature changes.'],
] as const;

function quiet(now: number): TranscriptBuilder {
  const b = transcript({ cwd: '/home/dev/orchard-ml', branch: 'features', start: ago(60 * 26, now) }).customTitle(DEMO_TITLES.quiet);
  for (const [prompt, reply] of QUIET_STEPS) {
    b.human(prompt);
    if (prompt.startsWith('Retrain')) b.tool('Bash', { command: 'python train.py', description: 'Train the model' }, 'done');
    b.say(reply);
  }
  return b.awaySummary('Features were pruned and a holiday flag added; error is 6% lower and a draft pull request is open.');
}

const LIMITER_BEFORE = `export function limit(bucket, handler) {
  return (request) => handler(request);
}
`;
const LIMITER_AFTER = `const WINDOW_SECONDS = 60;

export function limit(bucket, handler) {
  return (request) => {
    const reply = handler(request);
    if (!bucket.take(request.key)) return { status: 429 };
    return reply;
  };
}
`;

/**
 * A real git repository for a build's session to live in: one commit, then an uncommitted
 * change, so a review has something to read. Returns the directory and the commit.
 */
function demoRepo(root: string, name: string): { dir: string; base: string; hash: string } {
  const dir = join(root, 'repos', name);
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'docs', 'specs'), { recursive: true });
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }).toString().trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'src', 'limiter.js'), LIMITER_BEFORE);
  writeFileSync(join(dir, 'docs', 'specs', 'retry-after-design.md'), '# Retry-After\n\nA caller over the limit is refused before the handler runs, and told when to retry.\n');
  git('add', '-A');
  git('-c', 'user.name=Atrium demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Start');
  writeFileSync(join(dir, 'src', 'limiter.js'), LIMITER_AFTER);
  const base = git('rev-parse', 'HEAD');
  // The same hash `diffSince` gives this change (no untracked files), so a review written here is not outdated.
  const diff = execFileSync('git', ['diff', '--no-color', '--no-ext-diff', base, '--'], { cwd: dir });
  return { dir, base, hash: hashChange(diff.toString(), [], '') };
}

function building(now: number, cwd: string, title: string): TranscriptBuilder {
  const b = transcript({ cwd, start: ago(50, now) }).customTitle(title);
  b.human('Callers we rate-limit should be told when to retry. Write that up first.');
  edit(b, join(cwd, 'docs/specs/retry-after-design.md')).say('The spec says a refused caller gets Retry-After, and is refused before the handler runs.');
  b.human('Build it');
  edit(b, join(cwd, 'src/limiter.js'));
  return b.say('The limiter refuses callers over the limit.');
}

/**
 * A session in a git repository of its own that wrote a spec and then code: the start of a build.
 * Under an id and title of the caller's choosing, so a test can have one to itself.
 */
export function writeBuildSession(
  root: string, id: string, title: string, now: number = Date.now(), project = `build-${id.slice(0, 8)}`,
): { cwd: string; base: string; hash: string } {
  const { dir, base, hash } = demoRepo(root, project);
  building(now, dir, title).write(join(root, 'claude'), id);
  return { cwd: dir, base, hash };
}

/** The demo's build: tracked, and reviewed once with findings waiting, so the Network opens with a review to triage. */
function writeDemoBuild(root: string, atriumHome: string, now: number): void {
  const { cwd, base, hash } = writeBuildSession(root, DEMO_IDS.build, DEMO_TITLES.build, now, 'harbor-gateway');
  const build: Build = {
    id: DEMO_BUILD_ID, title: DEMO_TITLES.build, cwd, baseRef: base, sessionIds: [DEMO_IDS.build], specPath: null, planPath: null,
    implementer: 'claude', phaseOverrides: {}, evidence: {}, lastEditBy: null, createdAt: now - 45 * MINUTE, closedAt: null,
  };
  const diff = { text: '', stat: '', files: ['src/limiter.js'], hash: 'demo', bytes: 0, insertions: 0, deletions: 0 };
  const reply = sampleReview({ cwd, baseRef: base, diff, specText: null, planText: null, focus: '', prior: [] });
  const review: Review = {
    id: DEMO_REVIEW_ID, buildId: DEMO_BUILD_ID, round: 1, reviewer: 'codex', model: 'default', baseRef: base, diffHash: hash, focus: '',
    status: 'done', startedAt: now - 12 * MINUTE, endedAt: now - 11 * MINUTE, verdict: reply.verdict, summary: reply.summary,
    findings: reply.findings.map((f, i) => ({ ...f, id: `demo-finding-${i + 1}`, state: 'open' as const })), outdated: false,
  };
  const dir = join(atriumHome, 'builds', DEMO_BUILD_ID);
  mkdirSync(join(dir, 'reviews'), { recursive: true });
  writeFileSync(join(dir, 'build.json'), JSON.stringify(BuildSchema.parse(build), null, 2));
  writeFileSync(join(dir, 'reviews', `${DEMO_REVIEW_ID}.json`), JSON.stringify(ReviewSchema.parse(review), null, 2));
}

/** One more session left waiting on the demo's question, under an id and title of the caller's choosing (each can be answered once). */
export function writeLeftQuestion(claudeHome: string, id: string, title: string, now: number = Date.now()): void {
  question(now, title).write(claudeHome, id);
}

/**
 * A session run in a terminal whose one turn ended a second before `now`, under an id and title
 * of the caller's choosing: written while Atrium is running, it is a turn that finished while it
 * watched. (The builder stamps its four entries ten seconds apart.)
 */
export function writeFinishedInTerminal(claudeHome: string, id: string, title: string, now: number = Date.now()): void {
  transcript({ cwd: '/home/dev/harbor-api', branch: 'main', start: new Date(now - 31_000).toISOString() })
    .customTitle(title)
    .human('Add a health check endpoint')
    .tool('Write', { file_path: '/home/dev/harbor-api/src/health.ts', content: 'export const ok = true;\n' }, 'written')
    .say('The health check is in place and answers 200.')
    .write(claudeHome, id);
}

/** Write the demo sessions and Atrium state under `root`; returns the two homes. */
export function writeDemoHome(root: string, now: number = Date.now()): { claudeHome: string; atriumHome: string } {
  const claudeHome = join(root, 'claude');
  const atriumHome = join(root, 'atrium');
  mkdirSync(claudeHome, { recursive: true });
  mkdirSync(atriumHome, { recursive: true });
  standardHome(claudeHome);
  question(now).write(claudeHome, DEMO_IDS.question);
  failed(now).write(claudeHome, DEMO_IDS.failed);
  quiet(now).write(claudeHome, DEMO_IDS.quiet);
  const docs = unseen(now);
  docs.write(claudeHome, DEMO_IDS.unseen);
  writeDemoBuild(root, atriumHome, now);
  // Run in Atrium, last looked at after its second turn: three turns are unseen.
  const state = {
    seen: { [DEMO_IDS.unseen]: { at: now - 100 * MINUTE, stationUuid: docs.uuids[1] } },
    atriumSessions: [DEMO_IDS.unseen],
    pins: [],
    archived: [],
    // Off: the fake driver's summary is the same filler sentence for every session, and it would
    // replace the sentences and recaps these sessions were written with. "Write a summary" in a
    // Brief still shows one on request.
    settings: { autoSummary: false },
  };
  writeFileSync(join(atriumHome, 'state.json'), JSON.stringify(state, null, 2));
  return { claudeHome, atriumHome };
}

function main(): void {
  const arg = process.argv[2];
  const root = arg === undefined ? mkdtempSync(join(tmpdir(), 'atrium-demo-')) : resolve(arg);
  mkdirSync(root, { recursive: true });
  writeDemoHome(root);
  process.stdout.write(`${root}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

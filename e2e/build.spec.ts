import { randomUUID } from 'node:crypto';
import { writeBuildSession } from '../scripts/demo-home';
import { DEMO_IDS, DEMO_TITLES, expect, test, workDir } from './fixtures';

test('(s) a build shows its phase on its row, and a finished review puts its session under Needs you', async ({ page, open, problems }) => {
  await open('/');
  const needs = page.getByRole('region', { name: /Needs you/ });
  const row = needs.locator(`[data-session="${DEMO_IDS.build}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-phase-mark]')).toContainText('Review');
  await expect(row.locator('[data-phase-mark][data-needs-owner]')).toHaveCount(1);
  await expect(row).toContainText('Codex review: 1 blocker, 1 major, 2 more to triage');
  // The phase mark sits on the meta line: a row with a build is as tall as one without.
  const plain = page.locator(`[data-session="${DEMO_IDS.question}"]`);
  await expect(plain.locator('[data-phase-mark]')).toHaveCount(0);
  const [withBuild, without] = await Promise.all([row.boundingBox(), plain.boundingBox()]);
  expect(withBuild?.height).toBe(without?.height);

  await open(`/s/${DEMO_IDS.build}`);
  await expect(page.getByRole('tab', { name: /Build/ })).toContainText('4');
  await page.keyboard.press('g');
  await page.keyboard.press('b');
  const build = page.getByRole('tabpanel', { name: /Build/ });
  await expect(build.getByRole('heading', { name: DEMO_TITLES.build })).toBeVisible();
  await expect(build.getByRole('button', { name: 'Review, in progress' })).toBeVisible();
  await expect(build.getByText('docs/specs/retry-after-design.md')).toBeVisible();
  await expect(build.getByText('The code changed after this review.')).toHaveCount(0);
  expect(problems.console).toEqual([]);
  expect(problems.csp).toEqual([]);
});

test('(t) a session is tracked as a build, reviewed, its findings triaged and sent, and reviewed again', async ({ page, open, api }) => {
  // A session and repository of its own each run: findings can be sent once.
  const id = randomUUID();
  const title = `Build under test ${id.slice(0, 8)}`;
  writeBuildSession(workDir(), id, title);
  await expect.poll(() => api('GET', `/sessions/${id}`).then(() => true, () => false)).toBe(true);
  await open(`/s/${id}`);
  await expect(page.getByRole('tab', { name: /Build/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Session menu' }).click();
  await page.getByRole('dialog', { name: 'Session menu' }).getByRole('button', { name: 'Track as a build' }).click();
  const build = page.getByRole('tabpanel', { name: /Build/ });
  await expect(build.getByRole('heading', { name: title })).toBeVisible();
  await expect(build.getByRole('button', { name: 'Implement, in progress' })).toBeVisible();
  await expect(build.getByRole('button', { name: 'Spec, done' })).toBeVisible();
  await expect(build.getByText(/Sends 1 file \(\+\d+ −\d+\), the spec and the plan to OpenAI on your account\./)).toBeVisible();

  await build.getByRole('button', { name: 'Review with Codex' }).click();
  await expect(build.getByText('Changes requested')).toBeVisible();
  await expect(build.getByRole('heading', { name: /Blockers 1/ })).toBeVisible();
  await expect(build.getByRole('checkbox')).toHaveCount(4);
  await expect(build.getByRole('button', { name: 'Review, in progress' })).toBeVisible();

  await build.getByRole('button', { name: 'Send 2 to session' }).click();
  await expect(build.getByText(/2 sent to/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Conversation' }).getByText(/Findings from a review of this work by Codex/).first()).toBeVisible();
  await expect(build.getByRole('checkbox')).toHaveCount(2);

  for (const box of await build.getByRole('checkbox').all()) await box.check();
  await build.getByRole('button', { name: 'Dismiss' }).click();
  await expect(build.getByText(/2 dismissed/)).toBeVisible();
  await expect(build.getByRole('button', { name: 'Review, done' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Build/ })).not.toContainText(/\d/);

  await build.getByRole('button', { name: 'Review again with Codex' }).click();
  await expect(build.getByText('Approved')).toBeVisible();
  await expect(build.getByText('2 from the last round fixed')).toBeVisible();
  await expect(build.getByText(/Round 1 · Codex · 4 findings/)).toBeVisible();

  await open('/');
  const row = page.locator(`[data-session="${id}"]`);
  await expect(row.locator('[data-phase-mark]')).toContainText('Reviewed');
  await expect(page.getByRole('region', { name: /Needs you/ }).locator(`[data-session="${id}"]`)).toHaveCount(0);
});

test('(u) builds and reviews switch off from the palette and come back', async ({ page, open, api }) => {
  await open('/');
  const mark = page.locator(`[data-session="${DEMO_IDS.build}"] [data-phase-mark]`);
  await expect(mark).toBeVisible();
  try {
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox', { name: 'Search sessions and actions' }).fill('builds and reviews');
    await page.getByRole('option', { name: 'Turn builds and reviews off' }).click();
    await expect(mark).toHaveCount(0);
    await expect(page.getByRole('region', { name: /Needs you/ }).locator(`[data-session="${DEMO_IDS.build}"]`)).toHaveCount(0);
    await open(`/s/${DEMO_IDS.build}`);
    await expect(page.getByRole('heading', { name: DEMO_TITLES.build })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Build/ })).toHaveCount(0);
  } finally {
    await api('PATCH', '/settings', { builds: true });
  }
  await open('/');
  await expect(mark).toContainText('Review');
});

test('(v) the pond shows the sessions as koi, names the one pointed at through its link, and opens it', async ({ page, open, problems }) => {
  await open('/');
  await page.getByRole('link', { name: /The pond/ }).click();
  await expect(page.getByRole('heading', { name: 'Pond' })).toBeVisible();
  const canvas = page.locator('.pond__canvas');
  await expect(canvas).toBeVisible();
  // Something is drawn: the canvas is not blank.
  await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
    const data = el.getContext('2d')?.getImageData(0, 0, el.width, el.height).data ?? new Uint8ClampedArray();
    let inked = 0;
    for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) inked += 1;
    return inked;
  })).toBeGreaterThan(2000);
  await canvas.click({ position: { x: 40, y: 40 } });
  const link = page.getByRole('navigation', { name: 'Sessions in the pond' }).getByRole('link', { name: new RegExp(DEMO_TITLES.question) });
  await link.focus();
  await expect(page.locator('.pond__label-title')).toContainText(DEMO_TITLES.question);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/s/${DEMO_IDS.question}`));
  await page.goBack();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Atrium' })).toBeVisible();
  expect(problems.console).toEqual([]);
  expect(problems.csp).toEqual([]);
});

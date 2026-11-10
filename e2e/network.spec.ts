import type { Brief } from '../shared/schema';
import { DEMO_IDS, DEMO_TITLES, expect, home, startSession, test, titleCount } from './fixtures';

const focusedName = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');

test('(a) the Network groups rows with needs-you first, counts them in the title, and j/Enter opens a session', async ({ page, open }) => {
  await open('/');
  const headings = page.getByRole('main').getByRole('heading', { level: 2 });
  await expect(headings.first()).toContainText('Needs you');
  await expect(page.getByRole('link', { name: DEMO_TITLES.question })).toBeVisible();
  await expect(page).toHaveTitle(/^\(\d+\) Atrium$/);
  expect(await titleCount(page)).toBeGreaterThanOrEqual(2);
  const order = await headings.allTextContents();
  const at = (label: string) => order.findIndex((t) => t.includes(label));
  expect(at('Needs you')).toBeLessThan(at('Stopped'));
  expect(at('Stopped')).toBeLessThan(at('Ready for you'));
  expect(at('Ready for you')).toBeLessThan(at('Quiet'));

  // The first j lands on the top row: the session that needs the owner most.
  await page.keyboard.press('j');
  const name = await focusedName(page);
  expect(name).toBe(await page.getByRole('main').getByRole('listitem').first().getByRole('link').first().textContent());
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
});

test('(b) a session with unseen turns shows "turns since you left"; back home its unseen chip is gone', async ({ page, open, api }) => {
  // Put the demo session back to "last seen after its second turn" so the test can repeat.
  const detail = await api<{ brief: Brief }>('GET', `/sessions/${DEMO_IDS.unseen}`);
  await api('POST', `/sessions/${DEMO_IDS.unseen}/seen`, { stationUuid: detail.brief.stations[1]?.uuid });
  await open('/');
  const row = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: DEMO_TITLES.unseen }) });
  await expect(row.getByText(/unseen turns/)).toBeVisible();

  const seen = page.waitForResponse((r) => r.url().endsWith(`/api/sessions/${DEMO_IDS.unseen}/seen`) && r.ok());
  await row.getByRole('link', { name: DEMO_TITLES.unseen }).click();
  await expect(page.getByRole('heading', { name: '3 turns since you left' })).toBeVisible();
  await seen;
  // The catch-up stays for this visit even though the session is now marked seen.
  await expect(page.getByRole('heading', { name: '3 turns since you left' })).toBeVisible();

  await home(page).click();
  await expect(page).toHaveURL(/\/$/);
  const back = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: DEMO_TITLES.unseen }) });
  await expect(back.getByRole('link', { name: DEMO_TITLES.unseen })).toBeVisible();
  await expect(back.getByText(/unseen turns/)).toHaveCount(0);
});

test('(h) the needs-you count in the title rises while a permission waits and falls once it is answered', async ({ page, open }) => {
  await open('/');
  await expect(page.getByRole('link', { name: DEMO_TITLES.question })).toBeVisible();
  const before = await titleCount(page);
  const id = await startSession(page, 'please ask permission');
  await expect(page.getByRole('button', { name: 'Allow once' })).toBeVisible();

  await home(page).click();
  await expect(page).toHaveTitle(`(${before + 1}) Atrium`);
  const needsYou = page.getByRole('main').getByRole('heading', { level: 2 }).first();
  await expect(needsYou).toContainText(`${before + 1}`);

  await page.goto(`/s/${id}`);
  await page.getByRole('button', { name: 'Allow once' }).click();
  await expect(page.getByRole('region', { name: 'Conversation' }).getByText('The tests pass.')).toBeVisible();
  await expect(page).toHaveTitle(before === 0 ? 'Atrium' : `(${before}) Atrium`);
});

test('(j) the Network works by keyboard alone: j, k, Enter, then g h back', async ({ page, open }) => {
  await open('/');
  await expect(page.getByRole('link', { name: DEMO_TITLES.question })).toBeVisible();
  const rows = page.getByRole('main').getByRole('listitem');
  const titleOf = async (n: number) => (await rows.nth(n).getByRole('link').first().textContent()) ?? '';
  await page.keyboard.press('j');
  const first = await focusedName(page);
  expect(first).toBe(await titleOf(0));
  await page.keyboard.press('j');
  const second = await focusedName(page);
  expect(second).toBe(await titleOf(1));
  await page.keyboard.press('j');
  expect(await focusedName(page)).toBe(await titleOf(2));
  await page.keyboard.press('k');
  expect(await focusedName(page)).toBe(second);
  await expect(page.getByRole('link', { name: second, exact: true }).first()).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(second);
  // The session's shortcuts are live once the view has loaded (the loading frame shows the title too).
  await expect(page.getByRole('region', { name: 'Conversation' })).toBeVisible();
  await page.keyboard.press('g');
  await page.keyboard.press('h');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: DEMO_TITLES.question })).toBeVisible();
  // Back on the Network, focus is on the row that was open.
  await expect(page.getByRole('link', { name: second, exact: true }).first()).toBeFocused();
});

import { DEMO_IDS, DEMO_TITLES, expect, test } from './fixtures';

type ThemeProbe = { atBody: string | null; atDomContentLoaded: string | null };

/** Records `<html data-theme>` when <body> is first parsed (before any module script runs) and at DOMContentLoaded. */
async function probeTheme(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: { atBody: string | null; atDomContentLoaded: string | null } = { atBody: null, atDomContentLoaded: null };
    (window as unknown as { __themeProbe: typeof probe }).__themeProbe = probe;
    const watch = new MutationObserver(() => {
      if (!document.body) return;
      probe.atBody = document.documentElement.getAttribute('data-theme');
      watch.disconnect();
    });
    // The init script runs before <html> exists, so watch the document itself.
    watch.observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => {
      probe.atDomContentLoaded = document.documentElement.getAttribute('data-theme');
    });
  });
}

const readProbe = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __themeProbe: ThemeProbe }).__themeProbe);

const ground = (page: import('@playwright/test').Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ground').trim());

test('(k) the palette opens with the shortcut, finds a session from scattered letters, and Enter opens it', async ({ page, open }) => {
  await open('/');
  await expect(page.getByRole('link', { name: DEMO_TITLES.question })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Search sessions and actions' });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('combobox')).toBeFocused();
  // With nothing typed, the sessions that need the owner lead the list.
  await expect(palette.getByRole('option').first()).toContainText(DEMO_TITLES.question);

  await page.keyboard.type('rwk dcs nav');
  const first = palette.getByRole('option').first();
  await expect(first).toContainText(DEMO_TITLES.unseen);
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/s/${DEMO_IDS.unseen}$`));
  await expect(palette).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(DEMO_TITLES.unseen);
});

test('(l) the palette is reachable from the Search control, closes on Escape, and can start a new session', async ({ page, open }) => {
  await open(`/s/${DEMO_IDS.quiet}`);
  await expect(page.getByRole('region', { name: 'Conversation' })).toBeVisible();
  const search = page.getByRole('button', { name: /^Search sessions/ });
  await search.click();
  const palette = page.getByRole('dialog', { name: 'Search sessions and actions' });
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expect(search).toBeFocused();

  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('new ses');
  await expect(palette.getByRole('option').first()).toHaveText('New session');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('region', { name: 'New session' })).toBeVisible();
});

test('(m) the rail lists the other sessions, marks the open one, and a click switches session', async ({ page, open }) => {
  await open(`/s/${DEMO_IDS.quiet}`);
  const rail = page.getByRole('navigation', { name: 'Sessions' });
  await expect(rail.getByRole('link', { name: new RegExp(`^${DEMO_TITLES.quiet} — `) })).toHaveAttribute('aria-current', 'page');
  const names = await rail.getByRole('link', { name: / — / }).evaluateAll((links) => links.map((l) => l.getAttribute('aria-label') ?? ''));
  const at = (title: string) => names.findIndex((name) => name.startsWith(title));
  expect(at(DEMO_TITLES.question)).toBeGreaterThanOrEqual(0);
  expect(at(DEMO_TITLES.question)).toBeLessThan(at(DEMO_TITLES.failed));
  expect(at(DEMO_TITLES.failed)).toBeLessThan(at(DEMO_TITLES.quiet));

  const target = rail.getByRole('link', { name: `${DEMO_TITLES.failed} — Failed` });
  // With many sessions the rail scrolls, and scrolling hides its tip: bring the mark into view first, then point at it.
  await target.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await target.hover();
  await expect(page.getByRole('tooltip')).toContainText('ledger-sync');
  await target.click();
  await expect(page).toHaveURL(new RegExp(`/s/${DEMO_IDS.failed}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(DEMO_TITLES.failed);
  await expect(target).toHaveAttribute('aria-current', 'page');

  // ⌥↑ steps to the session above on the rail; not while typing.
  await expect(page.getByRole('region', { name: 'Conversation' })).toBeVisible();
  const above = names[at(DEMO_TITLES.failed) - 1] as string;
  await page.locator('body').click({ position: { x: 600, y: 300 } });
  await page.keyboard.press('Alt+ArrowUp');
  await expect(rail.getByRole('link', { name: above, exact: true })).toHaveAttribute('aria-current', 'page');
});

test('(n) the scheme follows the system, a chosen scheme persists across a reload and is set before first paint, with no CSP violation', async ({ page, open, problems }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await probeTheme(page);
  await open('/');
  await expect(page.getByRole('link', { name: DEMO_TITLES.question })).toBeVisible();
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const darkGround = await ground(page);

  // 'system' is live: the OS switching scheme switches the app.
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');

  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('theme: li');
  await expect(page.getByRole('dialog').getByRole('option').first()).toHaveText('Theme: light');
  await page.keyboard.press('Enter');
  await expect(html).toHaveAttribute('data-theme', 'light');
  expect(await ground(page)).not.toBe(darkGround);

  await page.reload();
  await expect(page.getByRole('link', { name: DEMO_TITLES.question })).toBeVisible();
  await expect(html).toHaveAttribute('data-theme', 'light');
  // Applied by /theme.js while <head> was parsed: already light when <body> began and at DOMContentLoaded.
  expect(await readProbe(page)).toEqual({ atBody: 'light', atDomContentLoaded: 'light' });
  expect(problems.csp).toEqual([]);
  expect(problems.console).toEqual([]);
});

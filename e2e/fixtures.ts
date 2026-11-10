/**
 * Shared e2e helpers: the server's token (read from the temp ATRIUM_HOME), an authenticated
 * page, a small REST helper for setting up state, and a record of console errors and CSP
 * violations for the page.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';
import { DEMO_IDS, DEMO_TITLES } from '../scripts/demo-home';

export { DEMO_IDS, DEMO_TITLES, expect };

const root = (): string => {
  const value = process.env.ATRIUM_E2E_ROOT;
  if (value === undefined) throw new Error('ATRIUM_E2E_ROOT is not set; run through playwright.config.ts');
  return value;
};

export const workDir = (): string => root();
export const token = (): string => readFileSync(join(root(), 'atrium', 'token'), 'utf8').trim();

type Problems = { console: string[]; csp: string[] };

type Fixtures = {
  /** Open a path of the app with the launch token, as the printed link would. */
  open: (path?: string) => Promise<void>;
  /** Authenticated JSON call to the server's REST API; returns `data`. */
  api: <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;
  problems: Problems;
};

async function recordProblems(page: Page): Promise<Problems> {
  const problems: Problems = { console: [], csp: [] };
  page.on('console', (m) => {
    if (m.type() === 'error') problems.console.push(m.text());
  });
  page.on('pageerror', (e) => problems.console.push(`pageerror: ${e.message}`));
  await page.exposeFunction('__atriumCsp', (text: string) => problems.csp.push(text));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __atriumCsp(t: string): void }).__atriumCsp(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return problems;
}

export const test = base.extend<Fixtures>({
  problems: async ({ page }, use) => {
    await use(await recordProblems(page));
  },
  open: async ({ page, problems: _problems }, use) => {
    await use(async (path = '/') => {
      const sep = path.includes('?') ? '&' : '?';
      await page.goto(`${path}${sep}t=${token()}`);
    });
  },
  api: async ({ request }, use) => {
    await use(async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      const res = await request.fetch(`/api${path}`, {
        method,
        headers: { authorization: `Bearer ${token()}` },
        ...(body === undefined ? {} : { data: body }),
      });
      const json = (await res.json()) as { ok: boolean; data?: T; error?: { code: string; message: string } };
      if (!json.ok) throw new Error(`${method} ${path}: ${json.error?.code} ${json.error?.message}`);
      return json.data as T;
    });
  },
});

/** Start a session from the Network's New session panel and wait until it is open. */
export async function startSession(page: Page, prompt: string): Promise<string> {
  await page.getByRole('button', { name: /New session/ }).click();
  const panel = page.getByRole('region', { name: 'New session' });
  await panel.getByLabel('Directory').fill(workDir());
  await panel.getByLabel('First message').fill(prompt);
  await panel.getByRole('button', { name: /^Start/ }).click();
  await page.waitForURL(/\/s\/[0-9a-f-]{36}$/);
  return page.url().split('/s/')[1] as string;
}

/** The number of sessions needing the owner, from the page title "(n) Atrium". */
export async function titleCount(page: Page): Promise<number> {
  const match = /^\((\d+)\) /.exec(await page.title());
  return match ? Number(match[1]) : 0;
}

/** The way home from a session: the rail's mark. */
export function home(page: Page) {
  return page.getByRole('navigation', { name: 'Sessions' }).getByRole('link', { name: 'Network', exact: true });
}

export function composer(page: Page) {
  return page.getByRole('textbox', { name: 'Message Claude' });
}

export async function send(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await composer(page).press('Enter');
}

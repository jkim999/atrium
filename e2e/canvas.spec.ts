import type { Page } from '@playwright/test';
import { DEMO_TITLES, expect, send, startSession, test } from './fixtures';

const canvas = (page: Page) => page.getByRole('region', { name: 'Canvas' });
const conversation = (page: Page) => page.getByRole('region', { name: 'Conversation' });

async function openCanvas(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Canvas' }).click();
}

test('(d) a drawn diagram: select a node, ask, and the canvas chip and Noted: reply appear', async ({ page, open }) => {
  await open('/');
  await startSession(page, 'draw a diagram');
  await openCanvas(page);
  await expect(canvas(page).getByRole('tab', { name: /Auth service/ })).toBeVisible();
  await canvas(page).getByText('Token service', { exact: true }).click();
  const ask = page.getByRole('dialog').getByRole('textbox', { name: 'Ask or tell Claude about this' });
  await ask.fill('why is this separate from the gateway?');
  await ask.press('Enter');
  await expect(conversation(page).getByText('why is this separate from the gateway?')).toBeVisible();
  await expect(conversation(page).getByText(/^Noted: /)).toBeVisible();
});

test('(e) renaming a node counts one unsent change; Send puts a renamed-node chip in the conversation', async ({ page, open }) => {
  await open('/');
  await startSession(page, 'draw a diagram');
  await openCanvas(page);
  await canvas(page).getByText('DB', { exact: true }).dblclick();
  const rename = canvas(page).getByRole('textbox', { name: 'Rename DB' });
  await rename.fill('Postgres');
  await rename.press('Enter');
  const bar = canvas(page).getByRole('group', { name: 'Unsent changes' });
  await expect(bar).toContainText('1 change not sent');
  await bar.getByRole('button', { name: 'Send to Claude' }).click();
  await expect(conversation(page).getByText(/renamed node "DB" to "Postgres"/)).toBeVisible();
  await expect(canvas(page).getByRole('group', { name: 'Unsent changes' })).toHaveCount(0);
});

test('(f) options: Choose marks the option chosen', async ({ page, open }) => {
  await open('/');
  await startSession(page, 'give me options');
  await openCanvas(page);
  await expect(canvas(page).getByRole('tab', { name: /Cache choice/ })).toBeVisible();
  await canvas(page).getByRole('button', { name: 'Choose In-process LRU' }).click();
  await expect(canvas(page).getByText('Chosen', { exact: true })).toBeVisible();
  await expect(canvas(page).getByRole('button', { name: 'Choose In-process LRU' })).toHaveCount(0);
  await expect(conversation(page).getByText(/^Noted: /)).toBeVisible();
});

test('(i) a full pass through Network, Session and Canvas logs no console errors and no CSP violations', async ({ page, open, problems }) => {
  await open('/');
  await expect(page.getByRole('link', { name: DEMO_TITLES.quiet })).toBeVisible();
  await page.getByRole('link', { name: DEMO_TITLES.quiet }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(DEMO_TITLES.quiet);
  await page.getByRole('link', { name: 'Back to the Network' }).click();
  await startSession(page, 'draw a diagram');
  await openCanvas(page);
  await expect(canvas(page).getByText('Token service', { exact: true })).toBeVisible();
  await send(page, 'give me options');
  await expect(canvas(page).getByRole('tab', { name: /Cache choice/ })).toBeVisible();
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [document.fonts.check('14px "Overpass Variable"'), document.fonts.check('14px "Overpass Mono Variable"')];
  });
  expect(fonts).toEqual([true, true]);
  expect(problems.csp).toEqual([]);
  expect(problems.console).toEqual([]);
});

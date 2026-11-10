import type { Page } from '@playwright/test';
import { DEMO_IDS, DEMO_TITLES, expect, home, send, startSession, test } from './fixtures';

const canvas = (page: Page) => page.getByRole('region', { name: 'Canvas' });
const conversation = (page: Page) => page.getByRole('region', { name: 'Conversation' });

const panelTab = (page: Page, name: string) => page.getByRole('tablist', { name: 'Side panel' }).getByRole('tab', { name });

test('(o) the first prompt draws a visual: the Canvas shows it without a click', async ({ page, open }) => {
  await open('/');
  await startSession(page, 'draw a diagram');
  await expect(panelTab(page, 'Canvas')).toHaveAttribute('aria-selected', 'true');
  await expect(canvas(page).getByRole('tab', { name: /Auth service/ })).toBeVisible();
  await expect(canvas(page).getByText('Token service', { exact: true })).toBeVisible();
});

test('(p) a visual drawn while the owner was elsewhere is badged and listed on return, and its link opens it', async ({ page, open, api }) => {
  await open(`/s/${DEMO_IDS.quiet}`);
  await expect(conversation(page)).toBeVisible();
  await home(page).click();
  const id = await startSession(page, 'hello there');
  await expect(conversation(page).getByText('Done: hello there')).toBeVisible();
  await home(page).click();
  await expect(page).toHaveURL(/\/$/);
  // Claude draws while the owner is on the Network.
  await api('POST', `/sessions/${id}/messages`, { text: 'give me options' });
  await expect.poll(async () => (await api<{ visuals: unknown[] }>('GET', `/sessions/${id}`)).visuals.length).toBe(1);
  // A fresh page load, so this is a return visit and not the new-session flow.
  await page.goto(`/s/${id}`);
  await expect(panelTab(page, 'Brief')).toHaveAttribute('aria-selected', 'true');
  await expect(panelTab(page, 'Canvas')).toContainText('1 new');
  const drew = page.getByRole('region', { name: /since you left/i }).getByRole('button', { name: 'Claude drew Cache choice' });
  await drew.click();
  await expect(panelTab(page, 'Canvas')).toHaveAttribute('aria-selected', 'true');
  await expect(canvas(page).getByRole('tab', { name: /Cache choice/ })).toBeVisible();
  await expect(panelTab(page, 'Canvas')).not.toContainText('new');
});

test('(d) a drawn diagram: select a node, ask, and the canvas chip and Noted: reply appear', async ({ page, open }) => {
  await open('/');
  await startSession(page, 'draw a diagram');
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
  await home(page).click();
  await startSession(page, 'draw a diagram');
  await expect(canvas(page).getByText('Token service', { exact: true })).toBeVisible();
  await send(page, 'give me options');
  await expect(canvas(page).getByRole('tab', { name: /Cache choice/ })).toBeVisible();
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [document.fonts.check('14px "Stack Sans Text Variable"'), document.fonts.check('14px "JetBrains Mono Variable"')];
  });
  expect(fonts).toEqual([true, true]);
  expect(problems.csp).toEqual([]);
  expect(problems.console).toEqual([]);
});

test('(q) a fork starts with its first message, keeps the canvas, and leaves the original alone', async ({ page, open, api }) => {
  await open('/');
  const source = await startSession(page, 'draw a diagram');
  await expect(canvas(page).getByText('Token service', { exact: true })).toBeVisible();
  const turns = (await api<{ brief: { stations: unknown[] } }>('GET', `/sessions/${source}`)).brief.stations.length;
  const forked = await api<{ id: string }>('POST', `/sessions/${source}/fork`, { text: 'hello from the fork' });
  await page.goto(`/s/${forked.id}`);
  await expect(conversation(page).getByText('Done: hello from the fork')).toBeVisible();
  await panelTab(page, 'Canvas').click();
  await expect(canvas(page).getByText('Token service', { exact: true })).toBeVisible();
  expect((await api<{ brief: { stations: unknown[] } }>('GET', `/sessions/${source}`)).brief.stations.length).toBe(turns);
});

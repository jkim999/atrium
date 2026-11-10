import { expect, send, startSession, test } from './fixtures';

test('(c) a new session asks permission; Allow once lets the reply stream and the line gains a station', async ({ page, open }) => {
  await open('/');
  await startSession(page, 'please ask permission');
  const turns = page.getByRole('group', { name: 'Turns' }).getByRole('button');
  await expect(page.getByRole('heading', { name: 'Claude wants to run npm test' })).toBeVisible();
  await expect(turns).toHaveCount(1);

  await page.getByRole('button', { name: 'Allow once' }).click();
  await expect(page.getByRole('region', { name: 'Conversation' }).getByText('The tests pass.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Allow once' })).toHaveCount(0);

  await send(page, 'thanks, carry on');
  await expect(page.getByRole('region', { name: 'Conversation' }).getByText('Done: thanks, carry on')).toBeVisible();
  await expect(turns).toHaveCount(2);
});

test('(g) a pending permission card survives a reload', async ({ page, open }) => {
  await open('/');
  await startSession(page, 'please ask permission');
  await expect(page.getByRole('button', { name: 'Allow once' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Claude wants to run npm test' })).toBeVisible();
  await page.getByRole('button', { name: 'Allow once' }).click();
  await expect(page.getByRole('region', { name: 'Conversation' }).getByText('The tests pass.')).toBeVisible();
});

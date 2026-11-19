import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { writeLeftQuestion } from '../scripts/demo-home';
import { expect, send, startSession, test, workDir } from './fixtures';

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

test('(r) a question a session was left waiting on is answered from the Brief: it continues here and the answer is sent', async ({ page, open, api }) => {
  // A session of its own each run: the question can be answered once.
  const id = randomUUID();
  writeLeftQuestion(join(workDir(), 'claude'), id, `Left on a question ${id.slice(0, 8)}`);
  await expect.poll(() => api('GET', `/sessions/${id}`).then(() => true, () => false)).toBe(true);
  await open(`/s/${id}`);
  const brief = page.getByRole('tabpanel', { name: 'Brief' });
  await expect(brief.getByText('Left waiting on a question')).toBeVisible();
  await brief.getByRole('button', { name: /Per API key/ }).click();
  const conversation = page.getByRole('region', { name: 'Conversation' });
  await expect(conversation.getByText('Done: Answer to "Should limits apply per API key or per IP address?": Per API key')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message Claude' })).toBeVisible();
});

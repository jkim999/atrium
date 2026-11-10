import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeDetail, makeRequest, textItem, userItem } from './fixtures';
import { type Harness, sessionHarness } from './test-harness';

vi.mock('../canvas', () => ({ CanvasPanel: () => <div data-testid="canvas-panel" /> }));
vi.mock('../network/Line', () => ({ Line: () => <div data-testid="line" /> }));

describe('cards and focus', () => {
  let h: Harness;
  beforeEach(() => {
    h = sessionHarness(makeDetail({ entry: { title: 'Upload worker' } }), [
      userItem('st-2', 'Third prompt'), textItem('m2:t0', 'st-2', 'Working on it'),
    ]);
  });
  afterEach(() => h.restore());

  const id = () => h.detail.entry.id;
  const composer = () => screen.getByRole('textbox', { name: 'Message Claude' }) as HTMLTextAreaElement;
  const selected = (name: string) => screen.getByRole('tab', { name }).getAttribute('aria-selected');
  const ask = (partial = {}) => h.emit({ type: 'permission.requested', request: makeRequest(id(), partial) });

  it('a card that arrives while the owner is typing leaves focus, text and shortcuts alone', async () => {
    const user = userEvent.setup();
    await h.show();
    await user.type(composer(), 'I was typing ');
    ask();
    const card = await screen.findByRole('group', { name: 'Bash' });
    await user.keyboard('a careful note \\ b gh');
    expect(document.activeElement).toBe(composer());
    expect(composer().value).toBe('I was typing a careful note \\ b gh');
    expect(selected('Brief')).toBe('true');
    expect(screen.queryByText('the network')).toBeNull();
    expect(card.contains(document.activeElement)).toBe(false);
  });

  it('does not take focus from an empty composer either, and announces the card politely', async () => {
    const user = userEvent.setup();
    await h.show();
    await user.click(composer());
    const region = document.querySelector('[data-card-announcer]') as HTMLElement;
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toBe('');
    ask();
    await screen.findByRole('group', { name: 'Bash' });
    expect(document.activeElement).toBe(composer());
    expect(region.textContent).toBe('Claude is asking for permission to use Bash. Press Option A to go to it.');
    expect(document.querySelector('.ses-composer__hint')?.textContent).toContain('answer the card above');
  });

  it('⌥A reaches the card from the composer; a reaches it from anywhere that is not a field', async () => {
    const user = userEvent.setup();
    await h.show();
    await user.type(composer(), 'draft');
    ask();
    const card = await screen.findByRole('group', { name: 'Bash' });
    await user.keyboard('{Alt>}a{/Alt}');
    expect(document.activeElement).toBe(card);
    expect(composer().value).toBe('draft');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('a');
    expect(document.activeElement).toBe(card);
  });

  it('takes focus when the owner is not in a field, and not from a card being answered', async () => {
    await h.show();
    ask();
    const first = await screen.findByRole('group', { name: 'Bash' });
    expect(document.activeElement).toBe(first);
    ask({ id: 'req-2', toolName: 'Write', inputSummary: 'a.ts' });
    await screen.findByRole('group', { name: 'Write' });
    expect(document.activeElement).toBe(first);
  });

  it('does not take focus from a field on the canvas or from an open dialog', async () => {
    const user = userEvent.setup();
    await h.show();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    ask();
    await screen.findByRole('group', { name: 'Bash' });
    expect(document.activeElement).toBe(field);
    field.remove();

    await user.click(screen.getByRole('button', { name: 'Session menu' }));
    const menu = await screen.findByRole('dialog');
    ask({ id: 'req-2', toolName: 'Write', inputSummary: 'a.ts' });
    await screen.findByRole('group', { name: 'Write' });
    expect(menu.contains(document.activeElement)).toBe(true);
    // Single keys are inert over the dialog as well.
    await user.keyboard('c');
    expect(selected('Brief')).toBe('true');
  });

  it('after a card is answered, focus goes to the composer instead of the page', async () => {
    const user = userEvent.setup();
    await h.show();
    ask();
    const card = await screen.findByRole('group', { name: 'Bash' });
    await user.click(within(card).getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Bash' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(composer()));
  });

  it('after a card is answered with another still waiting, focus goes to that card', async () => {
    const user = userEvent.setup();
    await h.show();
    ask();
    ask({ id: 'req-2', toolName: 'Write', inputSummary: 'a.ts' });
    const first = await screen.findByRole('group', { name: 'Bash' });
    await user.click(within(first).getByRole('button', { name: 'Allow once' }));
    const second = screen.getByRole('group', { name: 'Write' });
    await waitFor(() => expect(document.activeElement).toBe(second));
  });
});

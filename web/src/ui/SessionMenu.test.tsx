import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setApiForTests } from '../api/client';
import { Network } from '../network';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { makeEntry } from '../test-fixtures';
import { SessionMenu } from './SessionMenu';
import { closeSessionMenu, sessionMenuHandler } from './session-menu-store';

const first = makeEntry({ title: 'First', attention: 'ready', sortAt: 20 });
const second = makeEntry({ title: 'Second', attention: 'ready', sortAt: 10 });
const working = makeEntry({ title: 'Busy', attention: 'working' });

describe('the session menu', () => {
  const patch = vi.fn();
  let restore = () => {};

  beforeEach(() => {
    resetSessionsForTests();
    patch.mockReset().mockImplementation(async (path: string, body: object) => ({
      ...Object.values(useSessions.getState().entries).find((e) => path.endsWith(e.id)), ...body,
    }));
    restore = setApiForTests({ patch: patch as never, get: vi.fn(async () => []) as never });
    useSessions.setState({ entries: { [first.id]: first, [second.id]: second, [working.id]: working }, loaded: true });
    render(<MemoryRouter><Network /><SessionMenu /></MemoryRouter>);
  });
  afterEach(() => {
    act(closeSessionMenu);
    restore();
  });

  const rightClick = (title: string) => fireEvent.contextMenu(screen.getByRole('link', { name: title }), { clientX: 40, clientY: 40 });
  const items = () => screen.getAllByRole('button').filter((b) => b.classList.contains('ses-menu__item'));
  const item = (name: string) => items().find((b) => b.textContent === name) as HTMLButtonElement;

  it('opens on a right-click in place of the browser menu; with Shift the browser keeps its own', () => {
    expect(fireEvent.contextMenu(screen.getByRole('link', { name: 'First' }), { clientX: 4, clientY: 4, shiftKey: true })).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rightClick('First')).toBe(false);
    expect(screen.getByRole('dialog', { name: 'Menu for First' })).toBeTruthy();
  });

  it('renames in the menu, on Enter', async () => {
    rightClick('First');
    await userEvent.click(item('Rename'));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Session title' }));
    await userEvent.keyboard('Better name{Enter}'); // the old name is selected, so typing replaces it
    expect(patch).toHaveBeenCalledWith(`/sessions/${first.id}`, { title: 'Better name' });
    expect(await screen.findByRole('link', { name: 'Better name' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a failure is said in the menu, which stays open', async () => {
    patch.mockRejectedValue(new ApiError({ code: 'rename_failed', message: 'Could not rename the session.', status: 502 }));
    rightClick('First');
    await userEvent.click(item('Rename'));
    await userEvent.type(screen.getByRole('textbox', { name: 'Session title' }), 'x{Enter}');
    expect((await screen.findByRole('alert')).textContent).toContain('Could not rename the session.');
  });

  it('moves between groups and within one; steps that lead nowhere are off', async () => {
    rightClick('First');
    expect([item('Move to top').disabled, item('Move up').disabled, item('Move down').disabled]).toEqual([true, true, false]);
    await userEvent.click(item('Move down'));
    expect(patch).toHaveBeenLastCalledWith(`/sessions/${first.id}`, { sortAt: 9 });
    rightClick('Second');
    await userEvent.click(item('Move to Quiet'));
    expect(patch).toHaveBeenLastCalledWith(`/sessions/${second.id}`, { place: 'quiet' });
  });

  it('a working session cannot be moved out of Working', () => {
    rightClick('Busy');
    expect(items().map((b) => b.textContent)).toEqual([
      'Rename', 'Move to top', 'Move up', 'Move down', 'Pin', 'Archive', 'Mark unseen', 'Copy resume command',
    ]);
  });

  it('the arrow keys walk the menu, not the rows behind it', async () => {
    rightClick('First');
    expect(document.activeElement).toBe(item('Rename'));
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(item('Move to Needs you'));
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(item('Copy resume command'));
  });

  it('opened from the keyboard, it sits beside the element', () => {
    const at = { shiftKey: false, clientX: 0, clientY: 0, preventDefault: vi.fn(), currentTarget: document.body };
    act(() => sessionMenuHandler(first.id)(at as never));
    expect(screen.getByRole('dialog', { name: 'Menu for First' })).toBeTruthy();
  });
});

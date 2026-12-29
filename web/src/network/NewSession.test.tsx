import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setApiForTests } from '../api/client';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { makeEntry } from '../test-fixtures';
import { NewSession } from './NewSession';

/** The directory suggestions on screen (the permission select has options of its own). */
function suggestions(): string[] {
  const list = screen.queryByRole('listbox');
  return list ? within(list).getAllByRole('option').map((o) => o.textContent ?? '') : [];
}

function Opened() {
  const { id } = useParams();
  return <p data-testid="opened">{id}</p>;
}

describe('NewSession', () => {
  let restoreApi = () => {};
  const get = vi.fn();
  const post = vi.fn();
  const onClose = vi.fn();

  function show() {
    return render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<NewSession onClose={onClose} />} />
          <Route path="/s/:id" element={<Opened />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  beforeEach(() => {
    resetSessionsForTests();
    get.mockReset().mockResolvedValue(['/work/atlas', '/work/borealis']);
    post.mockReset();
    onClose.mockReset();
    restoreApi = setApiForTests({ get: get as never, post: post as never });
  });
  afterEach(() => restoreApi());

  it('focuses the directory field and offers recent directories', async () => {
    show();
    const field = screen.getByRole('combobox', { name: 'Directory' });
    expect(document.activeElement).toBe(field);
    expect(get).toHaveBeenCalledWith('/dirs/recent');
    await userEvent.keyboard('{ArrowDown}');
    await screen.findByRole('listbox');
    expect(suggestions()).toEqual(['/work/atlas', '/work/borealis']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect((field as HTMLInputElement).value).toBe('/work/borealis');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('narrows the suggestions as a path is typed and accepts a free path', async () => {
    show();
    const field = screen.getByRole('combobox', { name: 'Directory' });
    await screen.findByRole('combobox', { name: 'Directory' });
    await userEvent.type(field, 'bor');
    await waitFor(() => expect(suggestions()).toEqual(['/work/borealis']));
    await userEvent.clear(field);
    await userEvent.type(field, '/somewhere/else');
    expect(suggestions()).toEqual([]);
    expect((field as HTMLInputElement).value).toBe('/somewhere/else');
  });

  it('sends the model only when one is chosen', async () => {
    post.mockResolvedValue(makeEntry({ title: 'Fresh' }));
    show();
    await userEvent.type(screen.getByRole('combobox', { name: 'Directory' }), '/work/atlas');
    await userEvent.type(screen.getByRole('textbox', { name: 'First message' }), 'Add the importer');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Model' }), 'Opus');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(post).toHaveBeenCalledWith('/sessions', { cwd: '/work/atlas', prompt: 'Add the importer', permissionMode: 'auto', model: 'opus' });
  });

  it('posts cwd, prompt and permission mode, then opens the new session', async () => {
    const created = makeEntry({ title: 'Fresh' });
    post.mockResolvedValue(created);
    show();
    await userEvent.type(screen.getByRole('combobox', { name: 'Directory' }), '/work/atlas');
    await userEvent.type(screen.getByRole('textbox', { name: 'First message' }), 'Add the importer');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Permission mode' }), 'Accept edits');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));

    expect(post).toHaveBeenCalledWith('/sessions', { cwd: '/work/atlas', prompt: 'Add the importer', permissionMode: 'acceptEdits' });
    await waitFor(() => expect(screen.getByTestId('opened').textContent).toBe(created.id));
    expect(useSessions.getState().entries[created.id]?.title).toBe('Fresh');
    expect(onClose).toHaveBeenCalled();
  });

  it('offers the four permission modes, Auto first and chosen', () => {
    show();
    const select = screen.getByRole('combobox', { name: 'Permission mode' }) as HTMLSelectElement;
    expect([...select.options].map((o) => [o.textContent, o.value])).toEqual([
      ['Auto', 'auto'], ['Manual', 'default'], ['Accept edits', 'acceptEdits'], ['Plan', 'plan'],
    ]);
    expect(select.value).toBe('auto');
  });

  it('shows a bad directory inline under the field', async () => {
    post.mockRejectedValue(new ApiError({ code: 'bad_cwd', message: 'That directory does not exist.', status: 400 }));
    show();
    const field = screen.getByRole('combobox', { name: 'Directory' });
    await userEvent.type(field, '/nope');
    await userEvent.type(screen.getByRole('textbox', { name: 'First message' }), 'Hello');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));

    const error = await screen.findByText('That directory does not exist.');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain(error.id);
    expect(document.activeElement).toBe(field);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('opened')).toBeNull();

    await userEvent.type(field, 'x');
    expect(screen.queryByText('That directory does not exist.')).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('shows any other failure beside the Start button', async () => {
    post.mockRejectedValue(new ApiError({ code: 'network', message: "Can't reach Atrium's server.", status: 0 }));
    show();
    await userEvent.type(screen.getByRole('combobox', { name: 'Directory' }), '/work/atlas');
    await userEvent.type(screen.getByRole('textbox', { name: 'First message' }), 'Hello');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect((await screen.findByRole('alert')).textContent).toContain("Can't reach Atrium's server.");
  });

  it('asks for a directory and a message before posting', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByText('Choose the directory to work in.')).toBeTruthy();
    await userEvent.type(screen.getByRole('combobox', { name: 'Directory' }), '/work/atlas');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByText('Write the first message for the session.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });

  it('shows the recent directories as soon as the field has focus, and one Escape still closes the panel', async () => {
    show();
    await screen.findByRole('listbox');
    expect(suggestions()).toEqual(['/work/atlas', '/work/borealis']);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape, but only closes the suggestions first when they are open', async () => {
    show();
    await userEvent.keyboard('{ArrowDown}');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still works when recent directories cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    get.mockRejectedValue(new ApiError({ code: 'network', message: 'down', status: 0 }));
    show();
    await waitFor(() => expect(warn).toHaveBeenCalled());
    await userEvent.keyboard('{ArrowDown}');
    expect(suggestions()).toEqual([]);
    warn.mockRestore();
  });
});

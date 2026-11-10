import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { makeEntry } from '../test-fixtures';
import { usePalette } from '../ui/palette-store';
import { Rail } from './Rail';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

const where = () => screen.getByTestId('where').textContent;

const quiet = makeEntry({ title: 'Quiet one', attention: 'quiet', project: 'orchard-ml', standing: 'Resting.' });
const ready = makeEntry({ title: 'Ready one', attention: 'ready' });
const working = makeEntry({ title: 'Working one', attention: 'working' });
const failed = makeEntry({ title: 'Failed one', attention: 'failed' });
const older = makeEntry({ title: 'Asked earlier', attention: 'needs_you', updatedAt: 10 });
const newer = makeEntry({
  title: 'Asked just now', attention: 'needs_you', updatedAt: 20, unseenStations: 3, project: 'harbor-api',
  standing: 'Waiting for your answer: per key or per IP?',
});
const batch = makeEntry({ title: 'Batch run', origin: 'programmatic' });
const archived = makeEntry({ title: 'Filed away', archived: true });
const all = [quiet, ready, working, failed, older, newer, batch, archived];

const marks = () => within(screen.getByRole('navigation', { name: 'Sessions' })).getAllByRole('link')
  .filter((link) => link.hasAttribute('data-rail-mark'));

function mount(at: string) {
  return render(
    <MemoryRouter initialEntries={[`/s/${at}`]}>
      <Routes>
        <Route path="/s/:id" element={<><Rail /><textarea aria-label="Message" /></>} />
        <Route path="/" element={<p>home</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

describe('Rail', () => {
  beforeEach(() => {
    resetSessionsForTests();
    usePalette.setState({ open: false, opener: null });
    useSessions.getState().apply({ type: 'sessions.changed', entries: all, removed: [] });
  });

  it('lists sessions in the Network order, leaving out batch runs and archived ones', () => {
    mount(ready.id);
    const expected = useSessions.getState().grouped().flatMap((group) => group.entries.map((entry) => entry.title));
    expect(expected).toEqual(['Asked just now', 'Asked earlier', 'Failed one', 'Working one', 'Ready one', 'Quiet one']);
    expect(marks().map((link) => link.getAttribute('aria-label')?.split(' — ')[0])).toEqual(expected);
  });

  it('keeps that list even when the Network is filtered to a project or shows batch runs', () => {
    useSessions.setState({ filters: { project: 'harbor-api', programmatic: true, archived: true } });
    mount(ready.id);
    expect(marks()).toHaveLength(6);
  });

  it('names each mark "<title> — <state>" and rings the open session', () => {
    mount(working.id);
    expect(screen.getByRole('link', { name: 'Failed one — Failed' })).toBeTruthy();
    const current = screen.getByRole('link', { name: 'Working one — Working' });
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(marks().filter((link) => link.hasAttribute('aria-current'))).toHaveLength(1);
  });

  it('shows an unseen count only on a needs-you session that has unseen turns', () => {
    mount(ready.id);
    const counts = document.querySelectorAll('[data-rail-count]');
    expect(counts).toHaveLength(1);
    expect(counts[0]?.textContent).toBe('3');
    expect(screen.getByRole('link', { name: 'Asked just now — Needs you' }).contains(counts[0] as Node)).toBe(true);
  });

  it('shows title, project and the standing sentence in a tip on focus and on hover', async () => {
    const user = userEvent.setup();
    mount(ready.id);
    const mark = screen.getByRole('link', { name: 'Asked just now — Needs you' });
    await user.hover(mark);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('Asked just now');
    expect(tip.textContent).toContain('harbor-api');
    expect(tip.textContent).toContain('Waiting for your answer: per key or per IP?');
    expect(tip.textContent).toContain('3 unseen turns');
    expect(mark.getAttribute('aria-describedby')).toBe(tip.id);
    await user.unhover(mark);
    expect(screen.queryByRole('tooltip')).toBeNull();
    mark.focus();
    expect((await screen.findByRole('tooltip')).textContent).toContain('harbor-api');
  });

  it('opens a session on click', async () => {
    const user = userEvent.setup();
    mount(ready.id);
    await user.click(screen.getByRole('link', { name: 'Failed one — Failed' }));
    expect(where()).toBe(`/s/${failed.id}`);
    expect(screen.getByRole('link', { name: 'Failed one — Failed' }).getAttribute('aria-current')).toBe('page');
  });

  it('⌥↓ and ⌥↑ move to the next and previous session and stop at the ends', async () => {
    const user = userEvent.setup();
    mount(working.id);
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(where()).toBe(`/s/${ready.id}`);
    await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}');
    expect(where()).toBe(`/s/${failed.id}`);
    await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{/Alt}');
    expect(where()).toBe(`/s/${newer.id}`);
  });

  it('⌥↓ does nothing while a text field has focus, or without ⌥', async () => {
    const user = userEvent.setup();
    mount(working.id);
    await user.keyboard('{ArrowDown}');
    expect(where()).toBe(`/s/${working.id}`);
    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(where()).toBe(`/s/${working.id}`);
  });

  it('from a session that is not on the rail, ⌥↓ goes to the first mark', async () => {
    const user = userEvent.setup();
    mount(batch.id);
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(where()).toBe(`/s/${newer.id}`);
  });

  it('has a home link and a search control at the top', async () => {
    const user = userEvent.setup();
    mount(ready.id);
    await user.click(screen.getByRole('button', { name: /^Search sessions/ }));
    expect(usePalette.getState().open).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Network' }));
    expect(where()).toBe('/');
  });

  it('is one stop in the tab order: Tab passes the list, the arrow keys move within it', async () => {
    const user = userEvent.setup();
    mount(working.id);
    expect(marks().filter((link) => link.tabIndex === 0).map((link) => link.getAttribute('aria-label'))).toEqual(['Working one — Working']);
    expect(marks().filter((link) => link.tabIndex === -1)).toHaveLength(5);

    await user.tab(); // home
    await user.tab(); // search
    await user.tab(); // the list: the open session's mark
    expect(document.activeElement).toBe(marks()[3]);
    await user.tab(); // out of the rail in one step
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }));

    marks()[3]!.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(marks()[4]);
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(marks()[2]);
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(marks()[0]);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(marks()[0]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(marks()[5]);
    // Moving focus does not switch session; Enter does.
    expect(where()).toBe(`/s/${working.id}`);
    await user.keyboard('{Enter}');
    expect(where()).toBe(`/s/${quiet.id}`);
  });

  it('a session that has no mark leaves the first mark as the tab stop', () => {
    mount(batch.id);
    expect(marks().findIndex((link) => link.tabIndex === 0)).toBe(0);
  });
});

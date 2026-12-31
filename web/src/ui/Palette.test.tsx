import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApiForTests } from '../api/client';
import { PREFS_KEY, usePrefs } from '../state/prefs';
import { resetSettingsForTests } from '../state/settings';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { resetStationIndexForTests, useStationIndex } from '../state/station-index';
import { makeEntry } from '../test-fixtures';
import { Palette } from './Palette';
import { PaletteTrigger } from './PaletteTrigger';
import { actionHits } from './palette-items';
import { usePalette } from './palette-store';
import { publishSessionActions } from './session-actions';
import { Shortcuts } from './Shortcuts';
import { useShortcuts } from './shortcuts-store';

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

const where = () => screen.getByTestId('where').textContent;
const optionNames = () => screen.getAllByRole('option').map((option) => option.textContent ?? '');

const rate = makeEntry({ title: 'Rate limits for the public API', project: 'harbor-api', attention: 'needs_you', sortAt: 50 });
const ledger = makeEntry({ title: 'Nightly ledger import', project: 'ledger-sync', attention: 'failed', sortAt: 90 });
const docs = makeEntry({ title: 'Rework the docs navigation', project: 'lantern-docs', attention: 'ready', sortAt: 70 });
const forecast = makeEntry({ title: 'Tune the forecast model features', project: 'orchard-ml', attention: 'quiet', sortAt: 80 });

describe('Palette', () => {
  let restore = () => {};
  const get = vi.fn();
  const patch = vi.fn();

  const mount = () => render(
    <MemoryRouter initialEntries={['/']}>
      <PaletteTrigger />
      <Palette />
      <Shortcuts />
      <Where />
    </MemoryRouter>,
  );

  beforeEach(() => {
    resetSessionsForTests();
    resetStationIndexForTests();
    localStorage.clear();
    usePalette.setState({ open: false, opener: null });
    useShortcuts.setState({ open: false, opener: null });
    usePrefs.setState({ theme: 'system' });
    resetSettingsForTests();
    get.mockReset().mockResolvedValue([]);
    patch.mockReset();
    restore = setApiForTests({ get: get as never, patch: patch as never });
    useSessions.getState().apply({ type: 'sessions.changed', entries: [rate, ledger, docs, forecast], removed: [] });
  });
  afterEach(() => restore());

  it.each([['{Meta>}k{/Meta}'], ['{Control>}k{/Control}']])('opens with %s and closes with the same chord', async (chord) => {
    const user = userEvent.setup();
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard(chord);
    expect(screen.getByRole('dialog', { name: 'Search sessions and actions' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    await user.keyboard(chord);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists needs-you sessions first, then recents, then actions, when nothing is typed', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: /Search/ }));
    const names = optionNames();
    expect(names.slice(0, 4).map((name) => name.split(/harbor|ledger-|lantern|orchard/)[0])).toEqual([
      rate.title, ledger.title, forecast.title, docs.title,
    ]);
    expect(names.slice(4)).toEqual([
      'New session', 'Move the ready session to Quiet', 'Theme: light', 'Theme: dark', 'Theme: system, current', 'Look: Graphite, current', 'Look: Transit', 'Show batch runs', 'Go to the pond', 'Keyboard shortcuts',
    ]);
  });

  it('offers the way to the Network only away from it', () => {
    const labels = (onNetwork: boolean) => actionHits('', { theme: 'system', batchRuns: false, onNetwork }).map((hit) => hit.label);
    expect(labels(true)).not.toContain('Go to Network');
    expect(labels(false)).toContain('Go to Network');
  });

  it('finds a session from a non-contiguous query and Enter opens it', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('rwk dcs');
    const first = screen.getAllByRole('option')[0] as HTMLElement;
    expect(first.textContent).toContain(docs.title);
    expect(first.getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Enter}');
    expect(where()).toBe(`/s/${docs.id}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ranks a title prefix above a word start above a subsequence, and breaks ties by attention', async () => {
    const user = userEvent.setup();
    const a = makeEntry({ title: 'Import the tariffs', attention: 'quiet' });
    const b = makeEntry({ title: 'Tariff import', attention: 'quiet' });
    const c = makeEntry({ title: 'Trim port list', attention: 'needs_you' });
    const d = makeEntry({ title: 'Import retries', attention: 'needs_you' });
    useSessions.getState().apply({ type: 'sessions.changed', entries: [a, b, c, d], removed: [rate.id, ledger.id, docs.id, forecast.id] });
    mount();
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('import');
    const titles = optionNames().filter((name) => name.includes('example')).map((name) => name.split('example')[0]);
    // prefix (needs-you before quiet), then word start, then scattered letters (tr-IM PORT)
    expect(titles).toEqual([d.title, a.title, b.title, c.title]);
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('tript');
    expect(optionNames()[0]).toContain(c.title);
  });

  it('moves with the arrows, wraps, and Enter runs the highlighted row', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('combobox').getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]?.id);
    await user.keyboard('{ArrowUp}{ArrowUp}');
    const options = screen.getAllByRole('option');
    expect(options[options.length - 1]?.getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Enter}');
    expect(where()).toBe('/');
    expect(screen.queryByRole('dialog', { name: 'Search sessions and actions' })).toBeNull();
  });

  it('Escape closes and returns focus to where it was', async () => {
    const user = userEvent.setup();
    mount();
    const trigger = screen.getByRole('button', { name: /Search/ });
    await user.click(trigger);
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('switches the theme and persists it', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('theme li');
    await user.keyboard('{Enter}');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toEqual({ theme: 'light' });
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('theme:');
    expect(optionNames()).toEqual(['Theme: light, current', 'Theme: dark', 'Theme: system']);
  });

  it('toggles batch runs and renames the action', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('batch');
    await user.click(screen.getByRole('option', { name: 'Show batch runs' }));
    expect(useSessions.getState().filters.programmatic).toBe(true);
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('batch');
    expect(optionNames()).toEqual(['Hide batch runs']);
  });

  it('New session goes to the Network with the intent to open the panel', async () => {
    const user = userEvent.setup();
    let state: unknown = null;
    function Spy() {
      state = useLocation().state;
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/s/abc']}>
        <Palette />
        <Spy />
        <Where />
      </MemoryRouter>,
    );
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('new');
    await user.keyboard('{Enter}');
    expect(where()).toBe('/');
    expect(state).toMatchObject({ newSession: expect.any(Number) });
  });

  it('finds a session by a turn label already in memory, shows the label and opens at that turn', async () => {
    const user = userEvent.setup();
    act(() => useStationIndex.getState().remember(forecast.id, forecast.updatedAt, [
      { uuid: 'st-7', label: 'Compare holiday calendars' },
    ]));
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('holiday');
    const option = screen.getAllByRole('option')[0] as HTMLElement;
    expect(within(option).getByText(forecast.title)).toBeTruthy();
    expect(within(option).getByText('Compare holiday calendars')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(where()).toBe(`/s/${forecast.id}?station=st-7`);
  });

  it('peeks at turn labels only for a query of three letters with no title match, and at most eight sessions', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 10 }, (_, i) => makeEntry({ title: `Batch ${i}`, project: 'bulk' }));
    useSessions.getState().apply({ type: 'sessions.changed', entries: many, removed: [] });
    get.mockImplementation(async (path: string) => (path === `/sessions/${rate.id}/stations`
      ? [{
        uuid: 'st-2', index: 1, outcome: 'done', seen: true, kind: 'prompt', at: 1, prompt: 'p', label: 'Sketch the zebra limiter',
        activity: { edits: 0, commands: 0, reads: 0, searches: 0, agents: 0, errors: 0 }, toolCalls: 0, files: [], replyExcerpt: '',
      }]
      : []));
    // The palette also reads the settings when it opens; that is not a peek.
    const peeks = () => get.mock.calls.map(([path]) => path as string).filter((path) => path !== '/settings');
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('ze');
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(peeks()).toEqual([]);
    await user.keyboard('b');
    await waitFor(() => expect(screen.getByText('Sketch the zebra limiter')).toBeTruthy());
    const paths = peeks();
    expect(paths).toHaveLength(8);
    expect(paths.every((path) => /^\/sessions\/[^/]+\/stations$/.test(path))).toBe(true);
    // a title match needs no peek
    get.mockClear();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('ledger');
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(peeks()).toEqual([]);
  });

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('qqqq');
    expect(screen.getByText(/Nothing matches “qqqq”/)).toBeTruthy();
  });

  it("lists the open session's actions first and runs the one chosen; they go when the session closes", async () => {
    const user = userEvent.setup();
    const fork = vi.fn();
    const withdraw = publishSessionActions([{ key: 'fork', label: 'Fork this session', run: fork }]);
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    expect(optionNames().slice(4, 6)).toEqual(['Fork this session', 'New session']);
    await user.keyboard('fork{Enter}');
    expect(fork).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => withdraw());
    await user.keyboard('{Meta>}k{/Meta}');
    expect(optionNames()).not.toContain('Fork this session');
  });

  it('? opens the shortcut sheet and Escape closes it; not while typing; the palette opens it too', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('?');
    const sheet = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(sheet).getByText('Write a message')).toBeTruthy();
    expect(within(sheet).getByText('Filter by project')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.keyboard('{Meta>}k{/Meta}');
    await user.keyboard('?');
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('keyboard{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Search sessions and actions' })).toBeNull();
  });

  it('offers the automatic-summaries switch once the server has said how it is set, and flips it', async () => {
    const user = userEvent.setup();
    get.mockImplementation(async (path: string) => (path === '/settings' ? { autoSummary: true } : []));
    patch.mockResolvedValue({ autoSummary: false });
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await waitFor(() => expect(optionNames()).toContain('Turn automatic summaries off'));
    await user.keyboard('automatic{Enter}');
    expect(patch).toHaveBeenCalledWith('/settings', { autoSummary: false });
    get.mockImplementation(async (path: string) => (path === '/settings' ? { autoSummary: false } : []));
    await user.keyboard('{Meta>}k{/Meta}');
    await waitFor(() => expect(optionNames()).toContain('Turn automatic summaries on'));
  });

  it('offers to move the ready sessions to Quiet while there are any, and does it', async () => {
    const user = userEvent.setup();
    patch.mockResolvedValue({ ...docs, attention: 'quiet' });
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    expect(optionNames()).toContain('Move the ready session to Quiet');
    await user.keyboard('move the ready{Enter}');
    expect(patch).toHaveBeenCalledWith(`/sessions/${docs.id}`, { place: 'quiet' });
    expect(actionHits('', { theme: 'system', batchRuns: false }).map((hit) => hit.id)).not.toContain('quiet-ready');
    expect(actionHits('', { theme: 'system', batchRuns: false, ready: 3 }).map((hit) => hit.label)).toContain('Move all 3 ready sessions to Quiet');
  });

  it('switches builds and reviews off and back on', async () => {
    const user = userEvent.setup();
    get.mockImplementation(async (path: string) => (path === '/settings' ? { autoSummary: true, builds: true } : []));
    patch.mockResolvedValue({ autoSummary: true, builds: false });
    mount();
    await user.keyboard('{Meta>}k{/Meta}');
    await waitFor(() => expect(optionNames()).toContain('Turn builds and reviews off'));
    await user.keyboard('builds and{Enter}');
    expect(patch).toHaveBeenCalledWith('/settings', { builds: false });
    get.mockImplementation(async (path: string) => (path === '/settings' ? { autoSummary: true, builds: false } : []));
    await user.keyboard('{Meta>}k{/Meta}');
    await waitFor(() => expect(optionNames()).toContain('Turn builds and reviews on'));
  });
});

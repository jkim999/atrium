import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SessionEntry, StationMark } from '@shared/schema';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setApiForTests } from '../api/client';
import { noteSessionOpened, resetLastSessionForTests } from '../state/last-session';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { makeEntry } from '../test-fixtures';
import { Network } from './index';
import { resetStationDetailsForTests } from './station-details';

// Read from disk: the test runner does not process CSS imports.
const css = readFileSync(resolve(process.cwd(), 'web/src/network/network.css'), 'utf8');

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match?.[1]) throw new Error(`network.css has no rule for ${selector}`);
  return match[1];
}

function tail(count: number, unseen = 0): StationMark[] {
  return Array.from({ length: count }, (_, i) => ({
    uuid: `st-${i}`, index: i, outcome: 'done' as const, seen: i < count - unseen, kind: 'prompt' as const,
  }));
}

function Opened() {
  const { id } = useParams();
  const { search } = useLocation();
  return <p data-testid="opened">{`${id}${search}`}</p>;
}

function show(entries: SessionEntry[], loaded = true) {
  useSessions.setState({ entries: Object.fromEntries(entries.map((e) => [e.id, e])), loaded });
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Network />} />
        <Route path="/s/:id" element={<Opened />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Network', () => {
  let restoreApi = () => {};
  const get = vi.fn();
  const post = vi.fn();

  beforeEach(() => {
    resetSessionsForTests();
    resetLastSessionForTests();
    resetStationDetailsForTests();
    get.mockReset().mockResolvedValue([]);
    post.mockReset();
    restoreApi = setApiForTests({ get: get as never, post: post as never });
  });
  afterEach(() => restoreApi());

  it('shows skeleton rows while the index loads', () => {
    show([], false);
    expect(screen.getByLabelText('Loading sessions').getAttribute('aria-busy')).toBe('true');
    // No session rows yet: the only link is the top bar's way to the pond.
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/pond']);
  });

  it('explains itself on first run and offers a new session', async () => {
    show([]);
    expect(screen.getByText(/Sessions you run in Claude Code appear here as lines/)).toBeTruthy();
    const empty = screen.getByTestId('empty-network');
    await userEvent.click(within(empty).getByRole('button', { name: /New session/ }));
    expect(screen.getByRole('combobox', { name: 'Directory' })).toBe(document.activeElement);
  });

  it('says so when the index could not be loaded, and retries', async () => {
    useSessions.setState({ loadError: new ApiError({ code: 'network', message: "Can't reach Atrium's server.", status: 0 }) });
    show([], false);
    expect(screen.getByRole('alert').textContent).toContain("Can't reach Atrium's server.");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(get).toHaveBeenCalledWith('/sessions');
  });

  it('renders group headings in attention order and hides empty groups', () => {
    show([
      makeEntry({ title: 'Quiet one', attention: 'quiet' }),
      makeEntry({ title: 'Ready one', attention: 'ready' }),
      makeEntry({ title: 'Needs one', attention: 'needs_you' }),
      makeEntry({ title: 'Needs two', attention: 'needs_you' }),
      makeEntry({ title: 'Failed one', attention: 'failed' }),
    ]);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Needs you2 sessions', 'Stopped1 session', 'Ready for you1 session', 'Quiet1 session']);
    expect(screen.queryByText('Working')).toBeNull();
  });

  it('the Ready group offers to move all of its sessions to Quiet, and no other group does', async () => {
    const patch = vi.fn(async () => ({}));
    restoreApi = setApiForTests({ patch: patch as never });
    const ready = [makeEntry({ attention: 'ready' }), makeEntry({ attention: 'ready' })];
    show([...ready, makeEntry({ attention: 'quiet' }), makeEntry({ attention: 'needs_you' })]);
    await userEvent.click(screen.getByRole('button', { name: 'Move all to Quiet' }));
    expect(patch.mock.calls.map((call) => call.slice(0, 2)).sort()).toEqual(ready.map((e) => [`/sessions/${e.id}`, { place: 'quiet' }]).sort());
  });

  it('a row has a button to put it away, except while it works or is already Quiet', () => {
    show([
      makeEntry({ title: 'Done', attention: 'ready' }), makeEntry({ title: 'Busy', attention: 'working' }), makeEntry({ title: 'Away', attention: 'quiet' }),
    ]);
    const has = (title: string) => within(screen.getByRole('link', { name: title }).closest('li')!).queryByRole('button', { name: 'Move to Quiet' }) !== null;
    expect([has('Done'), has('Busy'), has('Away')]).toEqual([true, false, false]);
  });

  it('rows keep their order while sessions work, and move when the owner speaks to one', () => {
    const a = makeEntry({ title: 'A', attention: 'working', sortAt: 20, updatedAt: 20 });
    const b = makeEntry({ title: 'B', attention: 'working', sortAt: 10, updatedAt: 10 });
    show([a, b]);
    const titles = () => [...document.querySelectorAll('[data-row-link]')].map((el) => el.textContent);
    act(() => useSessions.getState().apply({ type: 'sessions.changed', entries: [{ ...b, updatedAt: 99 }], removed: [] }));
    expect(titles()).toEqual(['A', 'B']);
    act(() => useSessions.getState().apply({ type: 'sessions.changed', entries: [{ ...b, updatedAt: 99, sortAt: 99 }], removed: [] }));
    expect(titles()).toEqual(['B', 'A']);
  });

  it('the first j lands on the top row, the next on the second; Enter opens it', async () => {
    const first = makeEntry({ title: 'First', attention: 'needs_you', sortAt: 9_000 });
    const second = makeEntry({ title: 'Second', attention: 'working', sortAt: 8_000 });
    show([second, first]);
    await userEvent.keyboard('j');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'First' }));
    await userEvent.keyboard('j');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Second' }));
    await userEvent.keyboard('{Enter}');
    expect(screen.getByTestId('opened').textContent).toBe(second.id);
  });

  it('the first k also lands on the top row instead of doing nothing', async () => {
    show([makeEntry({ title: 'Top', attention: 'needs_you' }), makeEntry({ title: 'Below', attention: 'quiet' })]);
    await userEvent.keyboard('k');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Top' }));
  });

  it('coming back from a session, focus returns to its row and j continues from there', async () => {
    const entries = ['A', 'B', 'C'].map((title, i) => makeEntry({ title, attention: 'quiet', sortAt: 9_000 - i }));
    noteSessionOpened(entries[1]!.id);
    show(entries);
    const linkB = screen.getByRole('link', { name: 'B' });
    await waitFor(() => expect(document.activeElement).toBe(linkB));
    expect(linkB.tabIndex).toBe(0);
    await userEvent.keyboard('j');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'C' }));
  });

  it('keeps the project name whole when there is no branch to share the line with', () => {
    show([makeEntry({ title: 'No git', project: 'demo' }), makeEntry({ title: 'In git', project: 'demo', branch: 'main' })]);
    const place = (title: string) => screen.getByRole('link', { name: title }).closest('li')?.querySelector('.session-row__place');
    expect(place('No git')?.hasAttribute('data-branch')).toBe(false);
    expect(place('In git')?.hasAttribute('data-branch')).toBe(true);
    // The place takes a definite share of the row, and only a project beside a branch is capped.
    expect(rule('.session-row__place')).toMatch(/flex:\s*1 1 auto/);
    expect(rule('.session-row__project')).not.toMatch(/max-width/);
    expect(rule('.session-row__place[data-branch] .session-row__project')).toMatch(/max-width:\s*70%/);
  });

  it('moves the roving focus with k and the arrow keys, and into a row’s stations', async () => {
    const entries = ['A', 'B', 'C'].map((title, i) =>
      makeEntry({ title, attention: 'quiet', sortAt: 9_000 - i, tail: tail(3), stationCount: 3 }),
    );
    show(entries);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'C' }));
    await userEvent.keyboard('k');
    const linkB = screen.getByRole('link', { name: 'B' });
    expect(document.activeElement).toBe(linkB);
    expect(linkB.tabIndex).toBe(0);
    expect(screen.getByRole('link', { name: 'A' }).tabIndex).toBe(-1);

    await userEvent.keyboard('{ArrowRight}');
    expect((document.activeElement as HTMLElement).dataset.station).toBe('st-2');
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
    expect(document.activeElement).toBe(linkB);
  });

  it('opens a session at the station that was clicked', async () => {
    const entry = makeEntry({ title: 'With stations', tail: tail(3), stationCount: 3 });
    show([entry]);
    await userEvent.click(screen.getByRole('button', { name: 'Turn 2, done' }));
    expect(screen.getByTestId('opened').textContent).toBe(`${entry.id}?station=st-1`);
  });

  it('opens New session with n, and closes it with Escape', async () => {
    show([makeEntry({ title: 'Only' })]);
    await userEvent.keyboard('n');
    const field = screen.getByRole('combobox', { name: 'Directory' });
    expect(field).toBe(document.activeElement);
    expect((field as HTMLInputElement).value).toBe('');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('combobox', { name: 'Directory' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /New session/ }));
  });

  it('focuses the project filter with /', async () => {
    show([makeEntry({ title: 'Only', project: 'atlas' })]);
    await userEvent.keyboard('/');
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Project' }));
  });

  it('filters by project and refetches when batch runs or archived are turned on', async () => {
    show([makeEntry({ title: 'In atlas', project: 'atlas' }), makeEntry({ title: 'In borealis', project: 'borealis' })]);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'atlas');
    expect(screen.queryByRole('link', { name: 'In borealis' })).toBeNull();
    expect(screen.getByRole('link', { name: 'In atlas' })).toBeTruthy();

    const batch = screen.getByRole('button', { name: 'Batch runs' });
    await userEvent.click(batch);
    expect(batch.getAttribute('aria-pressed')).toBe('true');
    expect(get).toHaveBeenCalledWith('/sessions?include=programmatic');
    await userEvent.click(screen.getByRole('button', { name: 'Archived' }));
    expect(get).toHaveBeenCalledWith('/sessions?include=programmatic,archived');
  });

  it('offers to clear filters when they hide every session', async () => {
    show([makeEntry({ title: 'In atlas', project: 'atlas' })]);
    act(() => {
      void useSessions.getState().setFilters({ project: 'nowhere' });
    });
    expect(screen.getByText('No sessions match these filters.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('link', { name: 'In atlas' })).toBeTruthy();
  });

  it('tags a standing sentence that came from a recap, a summary or an inference', () => {
    show([
      makeEntry({ title: 'R', standing: 'Wired the uploader.', standingSource: 'recap' }),
      makeEntry({ title: 'S', standing: 'Parser is done.', standingSource: 'summary' }),
      makeEntry({ title: 'I', standing: 'Asked: ship it?', standingSource: 'inferred' }),
      makeEntry({ title: 'L', standing: 'Plain label.', standingSource: 'label' }),
    ]);
    const tags = [...document.querySelectorAll('[data-standing-tag]')].map((t) => t.textContent);
    expect(tags.sort()).toEqual(['inferred', 'recap', 'summary']);
    const recapRow = screen.getByRole('link', { name: 'R' }).closest('[data-session]') as HTMLElement;
    expect(within(recapRow).getByText('recap')).toBeTruthy();
    expect(within(recapRow).getByText('Wired the uploader.')).toBeTruthy();
  });

  it('shows the unseen count and marks live terminal sessions', () => {
    show([
      makeEntry({ title: 'Unseen', unseenStations: 3, tail: tail(5, 3), stationCount: 5, attention: 'ready' }),
      makeEntry({ title: 'Term', live: 'external', externalPid: 4242, attention: 'working' }),
    ]);
    const unseenRow = screen.getByRole('link', { name: 'Unseen' }).closest('[data-session]') as HTMLElement;
    expect(unseenRow.querySelector('[data-unseen-chip]')?.textContent).toBe('+3 unseen turns');
    expect(unseenRow.querySelectorAll('[data-station][data-unseen="true"]')).toHaveLength(3);
    const termRow = screen.getByRole('link', { name: 'Term' }).closest('[data-session]') as HTMLElement;
    expect(within(termRow).getByText('in terminal')).toBeTruthy();
    expect(unseenRow.querySelector('[data-live-tag]')).toBeNull();
  });

  it('shows project, branch and a relative age in the title block', () => {
    const now = Date.now();
    show([makeEntry({ title: 'Aged', project: 'atlas', branch: 'feat/lines', updatedAt: now - 3 * 3_600_000 })]);
    const row = screen.getByRole('link', { name: 'Aged' }).closest('[data-session]') as HTMLElement;
    expect(row.querySelector('.session-row__place')?.textContent).toBe('atlas · feat/lines');
    expect(row.querySelector('time')?.textContent).toBe('3h');
  });

  it('truncates a very long title and keeps the whole of it in a title attribute', () => {
    const long = 'x'.repeat(300);
    show([makeEntry({ title: long })]);
    const link = screen.getByRole('link', { name: long });
    expect(link.getAttribute('title')).toBe(long);
    expect(link.className).toContain('session-row__title');
    expect(rule('.session-row__title')).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule('.session-row__title')).toMatch(/white-space:\s*nowrap/);
    expect(rule('.session-row')).toMatch(/min-width:\s*0/);
    expect(rule('.session-row__block')).toMatch(/min-width:\s*0/);
  });

  it('sets a quoted command in the standing sentence as code', () => {
    show([makeEntry({ title: 'Cmd', standing: 'Wants to run `npm test` now', standingSource: 'pending' })]);
    const code = screen.getByText('npm test');
    expect(code.tagName).toBe('CODE');
    expect(code.parentElement?.textContent).toBe('Wants to run npm test now');
  });

  it('wraps the standing sentence under the line below 900px', () => {
    expect(css).toMatch(/@media \(max-width: 899px\)/);
  });

  it('fetches a row’s station details once, when its line is first pointed at', async () => {
    const entry = makeEntry({ title: 'Detailed', tail: tail(2), stationCount: 2 });
    const stations = tail(2).map((mark, i) => ({
      ...mark, at: 1, prompt: `prompt ${i}`, label: `Label ${i}`,
      activity: { edits: 1, reads: 0, commands: 0, searches: 0, agents: 0, errors: 0 },
      toolCalls: 1, files: [], replyExcerpt: '',
    }));
    get.mockImplementation(async (path: string) => (path === `/sessions/${entry.id}/stations` ? stations : []));
    show([entry]);
    await userEvent.hover(screen.getByRole('button', { name: 'Turn 2, done' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn 2: Label 1, done' })).toBeTruthy());
    await userEvent.hover(screen.getByRole('button', { name: 'Turn 1: Label 0, done' }));
    expect(get.mock.calls.filter(([path]) => path === `/sessions/${entry.id}/stations`)).toHaveLength(1);
  });
});

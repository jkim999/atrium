import type { SessionDetail, TimelineItem } from '@shared/schema';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setApiForTests } from '../api/client';
import type { LineProps } from '../network/Line';
import { resetOpenSessionForTests, useOpenSession } from '../state/open-session';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { useSessionActions } from '../ui/session-actions';
import { makeBrief, makeDetail, makeRequest, makeStation, textItem, toolItem, userItem } from './fixtures';
import { SessionView } from './index';

vi.mock('../canvas', () => ({ CanvasPanel: () => <div data-testid="canvas-panel" /> }));
vi.mock('../network/Line', () => ({
  Line: (props: LineProps) => (
    <div
      data-testid="line"
      data-running={String(Boolean(props.running))}
      data-last={props.marks.at(-1)?.outcome}
      data-active={props.activeUuid}
    >
      {props.marks.map((mark) => (
        <button key={mark.uuid} type="button" onClick={() => props.onStation?.(mark.uuid)}>
          {`go to turn ${mark.index + 1}`}
        </button>
      ))}
    </div>
  ),
}));

const store = () => useOpenSession.getState();

describe('SessionView', () => {
  let detail: SessionDetail;
  let timeline: TimelineItem[];
  let restore = () => {};
  const get = vi.fn();
  const post = vi.fn();
  const patch = vi.fn();
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    resetSessionsForTests();
    resetOpenSessionForTests();
    localStorage.clear();
    detail = makeDetail({ entry: { title: 'Upload worker' } });
    timeline = [
      userItem('st-0', 'First prompt'), textItem('m0:t0', 'st-0', 'Done with the first.'),
      userItem('st-1', 'Second prompt'), toolItem('tool-1', 'st-1'),
      userItem('st-2', 'Third prompt'), textItem('m2:t0', 'st-2', 'Working on it'),
    ];
    get.mockReset().mockImplementation(async (path: string) => (path.includes('/timeline') ? timeline : detail));
    post.mockReset().mockResolvedValue({ uuid: 'sent-1' });
    patch.mockReset().mockResolvedValue(null);
    restore = setApiForTests({ get: get as never, post: post as never, patch: patch as never });
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  afterEach(() => {
    restore();
  });

  const id = () => detail.entry.id;
  const emit = (event: Parameters<ReturnType<typeof store>['apply']>[0]) => act(() => store().apply(event));

  function Where() {
    const location = useLocation();
    return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
  }

  async function show(query = '') {
    const view = render(
      <MemoryRouter initialEntries={[`/s/${id()}${query}`]}>
        <Where />
        <Routes>
          <Route path="/s/:id" element={<SessionView />} />
          <Route path="/" element={<p>the network</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: /Upload worker/ });
    return view;
  }

  const working = () => {
    detail = makeDetail({ entry: { ...detail.entry, attention: 'working', running: { startedAt: 1, toolCalls: 2 } } });
  };

  it('shows a skeleton while loading, then the conversation', async () => {
    render(
      <MemoryRouter initialEntries={[`/s/${id()}`]}>
        <Routes><Route path="/s/:id" element={<SessionView />} /></Routes>
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Loading session')).toBeTruthy();
    expect(await screen.findByText('Third prompt')).toBeTruthy();
    expect(screen.queryByLabelText('Loading session')).toBeNull();
  });

  it('keeps "2 turns since you left" on screen after the session is marked seen', async () => {
    detail = makeDetail({
      entry: detail.entry,
      brief: {
        stations: [makeStation(0), makeStation(1, { seen: false, label: 'Wire the retry queue' }), makeStation(2, { seen: false })],
        delta: { fromStation: 1, stations: 2, files: ['/work/example/src/queue.ts'], errors: 0 },
      },
    });
    await show();
    expect(screen.getByRole('heading', { name: '2 turns since you left' })).toBeTruthy();
    await act(() => store().markSeen());
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/seen`, { stationUuid: 'st-2' });
    const seen = detail.brief.stations.map((station) => ({ ...station, seen: true }));
    await emit({ type: 'brief.changed', sessionId: id(), brief: makeBrief({ sessionId: id(), stations: seen, delta: null }) });
    expect(store().detail?.brief.delta).toBeNull();
    const since = screen.getByRole('region', { name: '2 turns since you left' });
    expect(within(since).getByText('Wire the retry queue')).toBeTruthy();
    expect(within(since).getByText('queue.ts')).toBeTruthy();
  });

  it('appends timeline.delta text to the streaming item and replaces items that share an id', async () => {
    await show();
    await emit({ type: 'timeline.delta', sessionId: id(), itemId: 'm2:t0', text: ' right now' });
    expect(screen.getByText('Working on it right now')).toBeTruthy();
    await emit({ type: 'timeline.items', sessionId: id(), items: [textItem('m2:t0', 'st-2', 'All finished.')] });
    expect(screen.getByText('All finished.')).toBeTruthy();
    expect(screen.queryByText(/Working on it/)).toBeNull();
  });

  it('Enter sends and shows the pending prompt; Shift+Enter adds a line', async () => {
    const user = userEvent.setup();
    await show();
    const box = screen.getByRole('textbox', { name: 'Message Claude' });
    await user.type(box, 'Line one{Shift>}{Enter}{/Shift}line two');
    expect(post).not.toHaveBeenCalledWith(`/sessions/${id()}/messages`, expect.anything());
    await user.type(box, '{Enter}');
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/messages`, { text: 'Line one\nline two' });
    const sent = await screen.findByText(/Line one/);
    expect(sent.closest('[data-pending="true"]')).not.toBeNull();
    expect((box as HTMLTextAreaElement).value).toBe('');
  });

  it('keeps the draft and says why when sending fails', async () => {
    const user = userEvent.setup();
    post.mockRejectedValueOnce(new ApiError({ code: 'not_running', message: 'This session is not running.', status: 409 }));
    await show();
    const box = screen.getByRole('textbox', { name: 'Message Claude' });
    await user.type(box, 'Hello{Enter}');
    expect(await screen.findByText('This session is not running.')).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe('Hello');
  });

  it('Esc interrupts only while a turn is running, and the button reads Stop', async () => {
    const user = userEvent.setup();
    await show();
    const box = screen.getByRole('textbox', { name: 'Message Claude' });
    await user.type(box, '{Escape}');
    expect(post).not.toHaveBeenCalledWith(`/sessions/${id()}/interrupt`, undefined);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();

    const entry = { ...detail.entry, attention: 'working' as const, running: { startedAt: 1, toolCalls: 2 } };
    await emit({ type: 'sessions.changed', entries: [entry], removed: [] });
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.getByTestId('line').dataset.running).toBe('true');
    expect(screen.getByTestId('line').dataset.last).toBe('running');
    await user.type(box, '{Escape}');
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/interrupt`, undefined);
  });

  it('shows Stop alone while a turn runs, and Send beside it once there is something to queue', async () => {
    const user = userEvent.setup();
    working();
    await show();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Message Claude' }), 'and then this');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/messages`, { text: 'and then this' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Send' })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message Claude' }));
  });

  it('says Claude is working, on what and how hard, until the turn ends', async () => {
    working();
    detail = { ...detail, entry: { ...detail.entry, effort: 'high' } };
    await show();
    const line = () => document.querySelector('.ses-working');
    expect(screen.getByText('Claude is working')).toBeTruthy();
    await emit({ type: 'session.activity', sessionId: id(), activity: { startedAt: 1, thinking: true, outputTokens: 4200 } });
    expect(line()?.textContent).toContain('4.2k tokens · thinking with high effort');
    await emit({ type: 'session.activity', sessionId: 'another', activity: { startedAt: 1, thinking: false, outputTokens: 9 } });
    expect(line()?.textContent).toContain('thinking with high effort');
    await emit({ type: 'sessions.changed', entries: [{ ...detail.entry, attention: 'quiet', running: undefined }], removed: [] });
    expect(line()).toBeNull();
  });

  it('renders a requested permission, moves focus to it, and Allow once posts allow', async () => {
    const user = userEvent.setup();
    working();
    await show();
    await emit({ type: 'permission.requested', request: makeRequest(id(), { title: 'Run the test suite' }) });
    const card = screen.getByRole('group', { name: 'Run the test suite' });
    expect(within(card).getByText('npm test')).toBeTruthy();
    expect(card.contains(document.activeElement)).toBe(true);
    await user.click(within(card).getByRole('button', { name: 'Allow once' }));
    expect(post).toHaveBeenCalledWith('/permissions/req-1', { decision: 'allow' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull());
    expect(screen.getByText('Allowed')).toBeTruthy();
  });

  it('offers Always allow only when the request allows it, and Deny carries the note', async () => {
    const user = userEvent.setup();
    detail = { ...detail, pendingPermissions: [makeRequest(id(), { allowAlways: false })] };
    await show();
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Always allow' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Say what to do instead' }));
    await user.type(screen.getByRole('textbox', { name: 'What to do instead' }), 'use pnpm');
    await user.click(screen.getByRole('button', { name: 'Deny' }));
    expect(post).toHaveBeenCalledWith('/permissions/req-1', { decision: 'deny', note: 'use pnpm' });
  });

  it('collapses a cancelled request to a record with nothing left to press', async () => {
    detail = { ...detail, pendingPermissions: [makeRequest(id())] };
    await show();
    expect(screen.getByRole('button', { name: 'Always allow' })).toBeTruthy();
    await emit({ type: 'permission.resolved', sessionId: id(), requestId: 'req-1', outcome: 'cancelled' });
    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull();
    const record = screen.getByText('Cancelled').closest('[data-resolved]') as HTMLElement;
    expect(record.dataset.resolved).toBe('cancelled');
    expect(within(record).getByText('npm test')).toBeTruthy();
  });

  it('replaces the composer with the terminal note for an external session', async () => {
    const user = userEvent.setup();
    detail = makeDetail({ entry: { ...detail.entry, live: 'external', externalPid: 4242 } });
    await show();
    expect(screen.queryByRole('textbox', { name: 'Message Claude' })).toBeNull();
    expect(screen.getByText('Running in a terminal (pid 4242). Atrium is observing.')).toBeTruthy();
    post.mockResolvedValueOnce({ ...detail.entry, id: 'forked-id', title: 'Upload worker' });
    // A fork is created by its first message, so the button opens a field and sends nothing yet.
    await user.click(screen.getByRole('button', { name: 'Continue as a fork' }));
    expect(post).not.toHaveBeenCalledWith(`/sessions/${id()}/fork`, expect.anything());
    const first = screen.getByRole('textbox', { name: 'First message of the fork' });
    expect(first).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Start fork' })).toBeDisabled();
    await user.type(first, 'try it another way{Enter}');
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/fork`, { text: 'try it another way' });
  });

  it('backing out of the fork field puts focus back on the button that opened it', async () => {
    const user = userEvent.setup();
    detail = makeDetail({ entry: { ...detail.entry, live: 'none' } });
    await show();
    await user.click(screen.getByRole('button', { name: 'Continue as a fork' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Continue as a fork' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Continue as a fork' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Continue as a fork' })).toHaveFocus();
  });

  it('a running session can be forked from the command palette; cancelling gives the message field focus back', async () => {
    const user = userEvent.setup();
    await show();
    const fork = useSessionActions.getState().actions.find((action) => action.key === 'fork');
    expect(useSessionActions.getState().actions.map((action) => action.key)).not.toContain('continue');
    act(() => fork?.run());
    const field = await screen.findByRole('textbox', { name: 'First message of the fork' });
    await user.type(field, '{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message Claude' })));
  });

  it('offers Continue here when the session is not live, and disables the composer when also open in a terminal', async () => {
    const user = userEvent.setup();
    detail = makeDetail({ entry: { ...detail.entry, live: 'none' } });
    const first = await show();
    expect(screen.queryByRole('textbox', { name: 'Message Claude' })).toBeNull();
    post.mockResolvedValueOnce({ ...detail.entry, live: 'atrium', alsoOpenPid: 77 });
    await user.click(screen.getByRole('button', { name: 'Continue here' }));
    const box = await screen.findByRole('textbox', { name: 'Message Claude' });
    expect((box as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText(/^Also open in terminal \(pid 77\)/)).toBeTruthy();
    first.unmount();
  });

  it('renders script text inert', async () => {
    timeline = [userItem('st-2', 'Third prompt'), textItem('m9:t0', 'st-2', 'Look: <img src=x onerror=alert(1)> and <script>alert(2)</script>')];
    const { container } = await show();
    await screen.findByText(/Look:/);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
  });

  it('scrolls the conversation to a station when it is clicked on the line', async () => {
    const user = userEvent.setup();
    await show();
    scrollIntoView.mockClear();
    await user.click(screen.getByRole('button', { name: 'go to turn 2' }));
    const target = scrollIntoView.mock.contexts[0] as HTMLElement;
    expect(target.dataset.station).toBe('st-1');
    expect(target.dataset.flash).toBe('true');
  });

  it('opens at the station a Network link names, then drops the parameter', async () => {
    await show('?station=st-1');
    await waitFor(() => {
      const target = scrollIntoView.mock.contexts[0] as HTMLElement | undefined;
      expect(target?.dataset.station).toBe('st-1');
      expect(target?.dataset.flash).toBe('true');
      expect(screen.getByTestId('line').dataset.active).toBe('st-1');
      expect(screen.getByTestId('where').textContent).toBe(`/s/${id()}`);
    });
  });

  it('pages older turns in to reach a linked station, and gives up quietly after ten pages', async () => {
    const page = (n: number) => Array.from({ length: 100 }, (_, i) => toolItem(`p${n}-${i}`, 'st-2'));
    let pages = 0;
    get.mockImplementation(async (path: string) => {
      if (!path.includes('/timeline')) return detail;
      pages += 1;
      return page(pages);
    });
    await show('?station=st-0');
    await waitFor(() => expect(pages).toBe(11), { timeout: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(pages).toBe(11);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('switches the side panel from the keyboard, but not while typing', async () => {
    const user = userEvent.setup();
    await show();
    expect(screen.getByRole('tab', { name: 'Brief' }).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('c');
    expect(screen.getByRole('tab', { name: 'Canvas' }).getAttribute('aria-selected')).toBe('true');
    await user.type(screen.getByRole('textbox', { name: 'Message Claude' }), 'b');
    expect(screen.getByRole('tab', { name: 'Canvas' }).getAttribute('aria-selected')).toBe('true');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('b');
    expect(screen.getByRole('tab', { name: 'Brief' }).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('\\');
    expect(screen.queryByRole('tab', { name: 'Brief' })).toBeNull();
    await user.keyboard('gh');
    expect(await screen.findByText('the network')).toBeTruthy();
  });

  it('r moves focus to the message field, or to Continue here when the session is not running', async () => {
    const user = userEvent.setup();
    const view = await show();
    await user.keyboard('r');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message Claude' }));
    view.unmount();
    detail = makeDetail({ entry: { ...detail.entry, live: 'none' } });
    await show();
    await user.keyboard('r');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue here' }));
  });

  it('drops the record of a request settled in an earlier turn once a new turn starts', async () => {
    working();
    timeline = [userItem('st-1', 'Run the tests', { at: 40_000 })];
    await show();
    await emit({ type: 'permission.requested', request: makeRequest(id(), { at: 50_000 }) });
    await emit({ type: 'permission.resolved', sessionId: id(), requestId: 'req-1', outcome: 'allowed' });
    expect(screen.getByText('Allowed')).toBeTruthy();
    await emit({ type: 'timeline.items', sessionId: id(), items: [userItem('st-2', 'Now the next thing', { at: 60_000 })] });
    expect(screen.queryByText('Allowed')).toBeNull();
  });

  it('g n opens the next session that needs the owner, and does nothing when no other does', async () => {
    const user = userEvent.setup();
    await show();
    await user.keyboard('gn');
    expect(screen.getByTestId('where').textContent).toBe(`/s/${id()}`);
    const other = { ...detail.entry, id: '99999999-9999-4999-8999-999999999999', attention: 'needs_you' as const };
    act(() => useSessions.getState().apply({ type: 'sessions.changed', entries: [detail.entry, other], removed: [] }));
    await user.keyboard('gn');
    expect(screen.getByTestId('where').textContent).toBe(`/s/${other.id}`);
  });

  it('a recap written before later turns says how many turns it is behind', async () => {
    detail = makeDetail({
      entry: detail.entry,
      brief: { stations: [makeStation(0, { at: 1_000 }), makeStation(1, { at: 3_000 }), makeStation(2, { at: 4_000 })], recap: { text: 'Outline drafted.', at: 2_000 } },
    });
    await show();
    const brief = screen.getByRole('tabpanel', { name: 'Brief' });
    expect(within(brief).getByText('Outline drafted.')).toBeTruthy();
    expect(within(brief).getByText(/before the last 2 turns/)).toBeTruthy();
  });

  it('while its card is open below, the question record in the turn is one line and does not repeat the options', async () => {
    working();
    const input = { questions: [{ question: 'Which database?', multiSelect: false, options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] };
    const last = detail.brief.stations.at(-1)?.uuid ?? 'st-0';
    timeline = [userItem(last, 'Set it up'), toolItem('tool-q', last, { name: 'AskUserQuestion', summary: 'AskUserQuestion', input, result: undefined, status: 'running' })];
    await show();
    const conversation = screen.getByRole('region', { name: 'Conversation' });
    expect(within(conversation).getAllByText('Postgres')).toHaveLength(1);
    await emit({ type: 'permission.requested', request: makeRequest(id(), { kind: 'question', toolName: 'AskUserQuestion', questions: input.questions }) });
    expect(within(conversation).getByText('Waiting for an answer, below')).toBeTruthy();
    expect(within(conversation).getAllByText('Which database?')).toHaveLength(1);
    expect(within(conversation).getAllByRole('radio', { name: 'Postgres' })).toHaveLength(1);
  });

  it('renames inline with F2 and Enter; a failed rename restores the title and shows why', async () => {
    const user = userEvent.setup();
    await show();
    await user.keyboard('{F2}');
    const field = screen.getByRole('textbox', { name: 'Session title' });
    await user.clear(field);
    await user.type(field, 'Resumable uploads{Enter}');
    expect(patch).toHaveBeenCalledWith(`/sessions/${id()}`, { title: 'Resumable uploads' });
    expect(await screen.findByRole('heading', { name: /Resumable uploads/ })).toBeTruthy();

    patch.mockRejectedValueOnce(new ApiError({ code: 'error', message: 'Could not rename the session.', status: 500 }));
    await user.click(screen.getByRole('button', { name: 'Rename session' }));
    await user.type(screen.getByRole('textbox', { name: 'Session title' }), ' v2{Enter}');
    expect(await screen.findByText('Could not rename the session.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Resumable uploads$/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Rename session' }));
    await user.type(screen.getByRole('textbox', { name: 'Session title' }), 'zzz{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Session title' })).toBeNull();
    expect(patch).toHaveBeenCalledTimes(2);
  });

  it('shows the last error above the composer when failed, and Try again re-sends the last prompt', async () => {
    const user = userEvent.setup();
    detail = makeDetail({ entry: { ...detail.entry, attention: 'failed' } });
    timeline = [...timeline, { type: 'notice', id: 'n1', stationUuid: 'st-2', at: 13_000, level: 'error', text: 'API error: overloaded' }];
    await show();
    const strip = screen.getByRole('alert');
    expect(within(strip).getByText('API error: overloaded')).toBeTruthy();
    await user.click(within(strip).getByRole('button', { name: 'Try again' }));
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/messages`, { text: 'Third prompt' });
  });

  it('says a question is waiting in the terminal when there is nothing to answer here', async () => {
    detail = makeDetail({
      entry: { ...detail.entry, live: 'external', externalPid: 9 },
      brief: { pending: { kind: 'question', text: 'Which database?' } },
    });
    await show();
    expect(screen.getByText('Waiting in the terminal: Which database?')).toBeTruthy();
  });

  it('marks unseen from the menu', async () => {
    const user = userEvent.setup();
    await show();
    await user.click(screen.getByRole('button', { name: 'Session menu' }));
    await user.click(screen.getByRole('button', { name: 'Mark unseen' }));
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/seen`, { stationUuid: null });
    await user.click(screen.getByRole('button', { name: 'Session menu' }));
    await user.click(screen.getByRole('button', { name: 'Pin' }));
    expect(patch).toHaveBeenCalledWith(`/sessions/${id()}`, { pinned: true });
  });

  it('says so when the transcript is gone, with a way home', async () => {
    get.mockRejectedValue(new ApiError({ code: 'not_found', message: 'No such session.', status: 404 }));
    render(
      <MemoryRouter initialEntries={[`/s/${id()}`]}>
        <Routes><Route path="/s/:id" element={<SessionView />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: "This session's transcript is gone" })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the Network' })).toBeTruthy();
  });

  it('offers a retry when the session cannot be loaded', async () => {
    const user = userEvent.setup();
    get.mockRejectedValueOnce(new ApiError({ code: 'network', message: "Can't reach Atrium's server.", status: 0 }));
    render(
      <MemoryRouter initialEntries={[`/s/${id()}`]}>
        <Routes><Route path="/s/:id" element={<SessionView />} /></Routes>
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: /Upload worker/ })).toBeTruthy();
  });
});

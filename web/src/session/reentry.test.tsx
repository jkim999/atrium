import type { TimelineItem } from '@shared/schema';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canvasFor, sessionSlice } from '../state/canvas';
import { noteStartedHere, resetStartedHereForTests } from '../state/started-here';
import { markViewed } from '../state/viewed-visuals';
import { makeDetail, makeRequest, makeStation, makeVisual, textItem, toolItem, userItem } from './fixtures';
import { SessionView } from './index';
import { resetAnswerDraftsForTests } from './question-drafts';
import { type Harness, sessionHarness } from './test-harness';

vi.mock('../canvas', () => ({ CanvasPanel: () => <div data-testid="canvas-panel" /> }));
vi.mock('../network/Line', () => ({ Line: () => <div data-testid="line" /> }));

const QUESTION = {
  questions: [{
    question: 'Which database should it use?', header: 'Database', multiSelect: false,
    options: [{ label: 'Postgres', description: 'Relational, already deployed' }, { label: 'SQLite', description: 'One file' }],
  }],
};
const ANSWERED = 'User has answered your questions: "Which database should it use?"="Postgres". You can now continue with the user\'s answers in mind.';
const ask = (partial: Partial<Extract<TimelineItem, { type: 'tool' }>> = {}) => toolItem('tool-q', 'st-2', {
  name: 'AskUserQuestion', summary: 'AskUserQuestion', input: QUESTION, result: undefined, status: 'running', ...partial,
});

describe('re-entry', () => {
  let h: Harness;
  afterEach(() => {
    h.restore();
    resetStartedHereForTests();
    resetAnswerDraftsForTests();
  });

  const conversation = () => screen.getByRole('region', { name: 'Conversation' });
  const brief = () => screen.getByRole('tabpanel', { name: 'Brief' });
  const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(name) });
  const scrolledTo = () => h.scrollIntoView.mock.contexts.map((el) => (el as HTMLElement).dataset.station);
  const unseen = () => makeDetail({
    brief: {
      stations: [makeStation(0), makeStation(1, { seen: false, label: 'Wire the retries' }), makeStation(2, { seen: false, label: 'Run the suite' })],
      delta: { fromStation: 1, stations: 2, files: [], errors: 0 },
    },
  });
  const turns = (): TimelineItem[] => [
    userItem('st-0', 'First prompt'), textItem('m0:t0', 'st-0', 'Done with the first.'),
    userItem('st-1', 'Second prompt'), textItem('m1:t0', 'st-1', 'Retries wired.'),
    userItem('st-2', 'Third prompt'), textItem('m2:t0', 'st-2', 'Suite is green.'),
  ];

  describe('since you left takes the owner to what they missed', () => {
    it('opens the conversation at the first unseen turn, with Jump to latest offered', async () => {
      // jsdom lays nothing out: give the scroll area more content than fits.
      const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(4000);
      h = sessionHarness(unseen(), turns());
      await h.show();
      await waitFor(() => expect(scrolledTo()).toEqual(['st-1']));
      expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
      tall.mockRestore();
    });

    it('does not offer Jump to latest when the whole conversation is already in view', async () => {
      h = sessionHarness(unseen(), turns());
      await h.show();
      await waitFor(() => expect(scrolledTo()).toEqual(['st-1']));
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    });

    it('opens at the bottom when nothing is unseen', async () => {
      h = sessionHarness(makeDetail(), turns());
      await h.show();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(scrolledTo()).toEqual([]);
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    });

    it('lists each missed turn as a link that scrolls to that turn', async () => {
      const user = userEvent.setup();
      h = sessionHarness(unseen(), turns());
      await h.show();
      await waitFor(() => expect(scrolledTo()).toEqual(['st-1']));
      const link = within(brief()).getByRole('link', { name: /Run the suite/ });
      expect(link.getAttribute('href')).toBe('?station=st-2');
      await user.click(link);
      expect(scrolledTo().at(-1)).toBe('st-2');
    });
  });

  describe('a visual the owner has not seen is signalled, however it arrived', () => {
    const drawn = () => {
      const detail = unseen();
      return { ...detail, visuals: [makeVisual(detail.entry.id, 'v_a', 'Auth service', { kind: 'plan' }), makeVisual(detail.entry.id, 'v_b', 'Token cache plan', { revision: 3 })] };
    };

    it('badges the Canvas tab and lists what Claude drew or updated, as links that open it', async () => {
      const user = userEvent.setup();
      const detail = drawn();
      h = sessionHarness(detail, turns());
      markViewed(detail.entry.id, 'v_b', 2);
      await h.show();
      // The real panel hydrates the store from the detail; the stub does not.
      act(() => canvasFor(detail.entry.id).hydrate(detail.visuals));
      expect(within(tab('Canvas')).getByText('2')).toBeTruthy();
      const since = within(brief()).getByRole('region', { name: /since you left/ });
      expect(within(since).getByRole('button', { name: 'Claude drew Auth service' })).toBeTruthy();
      await user.click(within(since).getByRole('button', { name: 'Claude updated Token cache plan' }));
      expect(tab('Canvas').getAttribute('aria-selected')).toBe('true');
      expect(selectedVisual(detail.entry.id)).toBe('v_b');
    });

    it('says so even when no turn was missed', async () => {
      const detail = makeDetail();
      h = sessionHarness({ ...detail, visuals: [makeVisual(detail.entry.id, 'v_a', 'Auth service')] }, turns());
      await h.show();
      expect(within(brief()).getByRole('heading', { name: 'Since you left' })).toBeTruthy();
      expect(within(brief()).getByRole('button', { name: 'Claude drew Auth service' })).toBeTruthy();
      expect(within(brief()).queryByRole('button', { name: 'Catch me up' })).toBeNull();
    });

    it('a session this page just started shows the Canvas once its first drawing is there, without a click', async () => {
      const detail = makeDetail();
      const withVisual = { ...detail, visuals: [makeVisual(detail.entry.id, 'v_a', 'Auth service')] };
      h = sessionHarness(withVisual, turns());
      noteStartedHere(detail.entry.id);
      await h.show();
      expect(tab('Brief').getAttribute('aria-selected')).toBe('true');
      act(() => canvasFor(detail.entry.id).hydrate(withVisual.visuals));
      expect(tab('Canvas').getAttribute('aria-selected')).toBe('true');
      expect(selectedVisual(detail.entry.id)).toBe('v_a');
    });

    it('does not switch for a session opened later, or one started more than thirty seconds ago', async () => {
      const detail = makeDetail();
      const withVisual = { ...detail, visuals: [makeVisual(detail.entry.id, 'v_a', 'Auth service')] };
      h = sessionHarness(withVisual, turns());
      noteStartedHere(detail.entry.id, Date.now() - 31_000);
      await h.show();
      act(() => canvasFor(detail.entry.id).hydrate(withVisual.visuals));
      expect(tab('Brief').getAttribute('aria-selected')).toBe('true');
      expect(within(tab('Canvas')).getByText('1')).toBeTruthy();
    });
  });

  describe('questions are readable where the owner looks', () => {
    it('a question waiting in a terminal is shown in the Brief with its options, read-only', async () => {
      h = sessionHarness(
        makeDetail({ entry: { live: 'external', externalPid: 9 }, brief: { pending: { kind: 'question', text: 'Which database should it use?' } } }),
        [...turns(), ask()],
      );
      await h.show();
      const asked = within(brief()).getByRole('region', { name: "Claude's question" });
      expect(within(asked).getByText('Waiting in the terminal')).toBeTruthy();
      expect(within(asked).getByText('Which database should it use?')).toBeTruthy();
      expect(within(asked).getByText('Postgres')).toBeTruthy();
      expect(within(asked).getByText('One file')).toBeTruthy();
      expect(within(asked).queryByRole('radio')).toBeNull();
    });

    it('a session that is not live anywhere does not claim a terminal is waiting', async () => {
      h = sessionHarness(
        makeDetail({ entry: { live: 'none' }, brief: { pending: { kind: 'question', text: 'Which database should it use?' } } }),
        [...turns(), ask()],
      );
      await h.show();
      expect(screen.queryByText(/Waiting in the terminal/)).toBeNull();
      expect(within(brief()).getByText('Left waiting on a question')).toBeTruthy();
      expect(within(brief()).getByText(/Choosing one continues the session here and sends it as your reply/)).toBeTruthy();
    });

    it('a question the session was left on is answered by choosing: the session continues here and the answer is sent', async () => {
      const user = userEvent.setup();
      h = sessionHarness(
        makeDetail({ entry: { live: 'none' }, brief: { pending: { kind: 'question', text: 'Which database should it use?' } } }),
        [...turns(), ask()],
      );
      await h.show();
      const id = h.detail.entry.id;
      await user.click(within(brief()).getByRole('button', { name: /Postgres/ }));
      await waitFor(() => expect(h.post).toHaveBeenCalledWith(`/sessions/${id}/messages`, { text: 'Answer to "Which database should it use?": Postgres' }));
      expect(h.post.mock.calls.map(([path]) => path as string).filter((path) => !path.endsWith('/seen'))).toEqual([`/sessions/${id}/continue`, `/sessions/${id}/messages`]);
    });

    it('says the answer was not sent when continuing fails, and a question with several parts is typed, not chosen', async () => {
      const user = userEvent.setup();
      h = sessionHarness(
        makeDetail({ entry: { live: 'none' }, brief: { pending: { kind: 'question', text: 'Which database should it use?' } } }),
        [...turns(), ask()],
      );
      h.post.mockRejectedValueOnce(new Error('boom'));
      await h.show();
      await user.click(within(brief()).getByRole('button', { name: /SQLite/ }));
      expect((await within(brief()).findByRole('alert')).textContent).toMatch(/Your answer was not sent/);
      h.restore();

      const two = { questions: [...QUESTION.questions, { ...QUESTION.questions[0], question: 'And which cache?' }] };
      h = sessionHarness(
        makeDetail({ entry: { live: 'none' }, brief: { pending: { kind: 'question', text: 'Which database should it use?' } } }),
        [...turns(), ask({ input: two })],
      );
      await h.show();
      const briefs = screen.getAllByRole('tabpanel', { name: 'Brief' });
      const last = briefs[briefs.length - 1] as HTMLElement;
      expect(within(last).queryByRole('button', { name: /Postgres/ })).toBeNull();
      expect(within(last).getByText('Continue the session here and type your answer.')).toBeTruthy();
    });

    it('opens on the Brief when nothing is drawn, even if the Canvas was the last tab chosen', async () => {
      h = sessionHarness(unseen(), turns());
      localStorage.setItem('atrium.panel', JSON.stringify({ tab: 'canvas' }));
      await h.show();
      expect(tab('Brief').getAttribute('aria-selected')).toBe('true');
      h.restore();
      h = sessionHarness({ ...unseen(), visuals: [makeVisual(unseen().entry.id, 'v_1', 'Plan')] }, turns());
      localStorage.setItem('atrium.panel', JSON.stringify({ tab: 'canvas' }));
      await h.show();
      const tabs = screen.getAllByRole('tab', { name: /Canvas/ });
      expect(tabs[tabs.length - 1]?.getAttribute('aria-selected')).toBe('true');
    });

    it('an Atrium-run question can be answered in the Brief, in step with the card in the conversation', async () => {
      const user = userEvent.setup();
      const detail = makeDetail({ brief: { pending: { kind: 'question', text: 'Which database should it use?' } } });
      const request = makeRequest(detail.entry.id, { kind: 'question', toolName: 'AskUserQuestion', inputSummary: 'AskUserQuestion', input: QUESTION, questions: QUESTION.questions, allowAlways: false });
      h = sessionHarness({ ...detail, pendingPermissions: [request] }, [...turns(), ask()]);
      await h.show();
      const inBrief = within(brief()).getByRole('group', { name: 'Claude has a question' });
      const inTurn = within(conversation()).getByRole('group', { name: 'Claude has a question' });
      // The conversation's card is the one that takes focus.
      expect(document.activeElement).toBe(inTurn);
      await user.click(within(inTurn).getByRole('radio', { name: 'SQLite' }));
      expect((within(inBrief).getByRole('radio', { name: 'SQLite' }) as HTMLInputElement).checked).toBe(true);
      await user.click(within(inBrief).getByRole('radio', { name: 'Postgres' }));
      expect((within(inTurn).getByRole('radio', { name: 'Postgres' }) as HTMLInputElement).checked).toBe(true);
      await user.click(within(inBrief).getByRole('button', { name: 'Submit answers' }));
      expect(h.post).toHaveBeenCalledWith('/permissions/req-1', {
        decision: 'allow', answers: { 'Which database should it use?': 'Postgres' },
      });
      await waitFor(() => expect(screen.queryByRole('group', { name: 'Claude has a question' })).toBeNull());
      // Until the turn carries the answer, the record line does: the question and what was answered.
      const record = conversation().querySelector('.ses-card-record') as HTMLElement;
      expect(record.textContent).toBe('AnsweredWhich database should it use?Postgres');
    });

    it('an answered question reads as the question and the answer, not as a bare tool row', async () => {
      h = sessionHarness(makeDetail(), [...turns(), ask({ result: ANSWERED, status: 'ok' }), textItem('m2:t1', 'st-2', 'Going with Postgres.')]);
      await h.show();
      const record = conversation().querySelector('.ses-asked') as HTMLElement;
      expect(within(record).getByText('Which database should it use?')).toBeTruthy();
      expect(within(record).getByText('Postgres')).toBeTruthy();
      expect(within(record).getByText('Answered')).toBeTruthy();
      expect(within(conversation()).queryByText('AskUserQuestion')).toBeNull();
    });

    it('once the turn records the answer, the card record does not repeat it', async () => {
      const detail = makeDetail();
      const request = makeRequest(detail.entry.id, { kind: 'question', toolName: 'AskUserQuestion', inputSummary: 'AskUserQuestion', input: QUESTION, questions: QUESTION.questions });
      h = sessionHarness({ ...detail, pendingPermissions: [request] }, [...turns(), ask()]);
      await h.show();
      h.emit({ type: 'permission.resolved', sessionId: detail.entry.id, requestId: 'req-1', outcome: 'allowed' });
      expect(conversation().querySelector('.ses-card-record')).not.toBeNull();
      h.emit({ type: 'timeline.items', sessionId: detail.entry.id, items: [ask({ result: ANSWERED, status: 'ok' })] });
      expect(conversation().querySelector('.ses-card-record')).toBeNull();
      expect(within(conversation()).getByText('Postgres')).toBeTruthy();
    });

    it('an unanswered question in the turn lists its options and says it waits', async () => {
      h = sessionHarness(
        makeDetail({ entry: { live: 'external' }, brief: { stations: [makeStation(0), makeStation(1), makeStation(2, { outcome: 'waiting' })] } }),
        [...turns(), ask()],
      );
      await h.show();
      const record = conversation().querySelector('.ses-asked') as HTMLElement;
      expect(within(record).getByText('Waiting for an answer')).toBeTruthy();
      expect(within(record).getByText('SQLite')).toBeTruthy();
    });
  });

  describe('a tool call with no result', () => {
    const running = toolItem('tool-9', 'st-2', { result: undefined, status: 'running' });
    const status = () => conversation().querySelector('[data-status]') as HTMLElement;

    it('reads "running" while the session is running the turn', async () => {
      h = sessionHarness(makeDetail({ entry: { attention: 'working', running: { startedAt: 1, toolCalls: 1 } } }), [...turns(), running]);
      await h.show();
      expect(status().dataset.status).toBe('running');
      expect(within(status()).getByText('running')).toBeTruthy();
    });

    it('reads "interrupted" once the session is not running, live or in history', async () => {
      h = sessionHarness(makeDetail(), [...turns(), running]);
      await h.show();
      expect(status().dataset.status).toBe('interrupted');
      expect(within(status()).getByText('interrupted')).toBeTruthy();
      expect(within(conversation()).queryByText('running')).toBeNull();
    });

    it('reads "interrupted" for a call the server settled without a result, and says nothing in a turn that ended in an error', async () => {
      const settled = toolItem('tool-9', 'st-1', { result: undefined, status: 'error' });
      h = sessionHarness(makeDetail(), [...turns().slice(0, 4), settled, ...turns().slice(4)]);
      await h.show();
      expect(within(status()).getByText('interrupted')).toBeTruthy();
      h.restore();

      document.body.innerHTML = '';
      h = sessionHarness(
        makeDetail({ brief: { stations: [makeStation(0), makeStation(1), makeStation(2, { outcome: 'error' })] } }),
        [...turns(), running],
      );
      render(
        <MemoryRouter initialEntries={[`/s/${h.detail.entry.id}`]}>
          <Routes><Route path="/s/:id" element={<SessionView />} /></Routes>
        </MemoryRouter>,
      );
      await screen.findAllByRole('region', { name: 'Conversation' });
      const tool = [...document.querySelectorAll<HTMLElement>('.ses-tool')].at(-1) as HTMLElement;
      expect(tool.dataset.status).toBe('none');
      expect(tool.querySelector('.ses-tool__status')).toBeNull();
    });
  });

  describe('small things', () => {
    it('the header has no back arrow; the rail carries the way home, and g h still works', async () => {
      const user = userEvent.setup();
      h = sessionHarness(makeDetail(), turns());
      await h.show();
      expect(screen.queryByRole('link', { name: 'Back to the Network' })).toBeNull();
      const home = within(screen.getByRole('navigation', { name: 'Sessions' })).getByRole('link', { name: 'Network' });
      expect(home.getAttribute('href')).toBe('/');
      await user.keyboard('gh');
      expect(await screen.findByText('the network')).toBeTruthy();
    });

    it('an empty finished reply leaves no block behind; one still being written does', async () => {
      h = sessionHarness(makeDetail(), [...turns(), textItem('m2:t9', 'st-2', '')]);
      await h.show();
      expect(conversation().querySelectorAll('.ses-reply')).toHaveLength(3);
      h.emit({ type: 'timeline.delta', sessionId: h.detail.entry.id, itemId: 'm3:t0', text: '' });
      expect(conversation().querySelectorAll('.ses-reply')).toHaveLength(4);
    });

    it('text typed while a message is being sent stays in the composer', async () => {
      const user = userEvent.setup();
      h = sessionHarness(makeDetail(), turns());
      let accept: (value: { uuid: string }) => void = () => {};
      h.post.mockImplementation((path: string) => (path.endsWith('/messages')
        ? new Promise((resolve) => { accept = resolve; })
        : Promise.resolve({ uuid: 'x' })));
      await h.show();
      const field = screen.getByRole('textbox', { name: 'Message Claude' }) as HTMLTextAreaElement;
      await user.type(field, 'first{Enter}');
      await user.type(field, ' and a second thought');
      await act(async () => accept({ uuid: 'sent-9' }));
      await waitFor(() => expect(field.value).toBe('and a second thought'));
    });

    it('a route that is not a session id shows "gone" and asks the server for nothing', async () => {
      h = sessionHarness(makeDetail(), turns());
      render(
        <MemoryRouter initialEntries={['/s/..%2Fdirs%2Frecent']}>
          <Routes><Route path="/s/:id" element={<SessionView />} /></Routes>
        </MemoryRouter>,
      );
      expect(await screen.findByRole('heading', { name: "This session's transcript is gone" })).toBeTruthy();
      expect(h.get).not.toHaveBeenCalled();
    });
  });
});

const selectedVisual = (sessionId: string): string | null => sessionSlice(sessionId).selectedId;

describe('the panel tab the app brings forward', () => {
  let h: Harness;
  afterEach(() => {
    h.restore();
    resetStartedHereForTests();
  });

  it('is not remembered: the next session opens on the tab the owner chose', async () => {
    const detail = makeDetail();
    const withVisual = { ...detail, visuals: [makeVisual(detail.entry.id, 'v_a', 'Auth service')] };
    h = sessionHarness(withVisual, []);
    noteStartedHere(detail.entry.id);
    await h.show();
    act(() => canvasFor(detail.entry.id).hydrate(withVisual.visuals));
    expect(screen.getByRole('tab', { name: /Canvas/ }).getAttribute('aria-selected')).toBe('true');
    expect(JSON.parse(localStorage.getItem('atrium.panel') ?? '{"tab":"brief"}').tab).toBe('brief');
  });

  it('is remembered when the owner picks it themselves', async () => {
    const user = userEvent.setup();
    h = sessionHarness(makeDetail(), []);
    await h.show();
    await user.click(screen.getByRole('tab', { name: /Canvas/ }));
    expect(JSON.parse(localStorage.getItem('atrium.panel') ?? '{}').tab).toBe('canvas');
  });
});

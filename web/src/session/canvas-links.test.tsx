import type { ServerEvent, SessionDetail, TimelineItem } from '@shared/schema';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApiForTests } from '../api/client';
import { type SocketHandle, setSocketFactoryForTests } from '../api/socket';
import type { LineProps } from '../network/Line';
import { canvasFor, resetCanvasForTests, sessionSlice, useCanvasStore } from '../state/canvas';
import { liveSocket, startLive } from '../state/live';
import { resetOpenSessionForTests, useOpenSession } from '../state/open-session';
import { resetSessionsForTests } from '../state/sessions';
import { Conversation } from './Conversation';
import { makeBrief, makeDetail, makeStation, makeVisual, textItem, toolItem, userItem } from './fixtures';
import { groupItems } from './groups';
import { SessionView } from './index';
import { lineStations, snapshotDelta, stationLabel } from './model';
import { PANEL_KEY, clampPanelWidth, panelWidth } from './panel-prefs';

vi.mock('../canvas', () => ({ CanvasPanel: () => <div data-testid="canvas-panel" /> }));
vi.mock('../network/Line', () => ({
  Line: (props: LineProps) => (
    <ol data-testid="line">
      {(props.stations ?? []).map((station) => <li key={station.uuid}>{station.label}</li>)}
    </ol>
  ),
}));

const ASK = '[canvas] On the diagram "Auth flow" (id v_3k2, revision 4) the user selected the node "Token service" and says: why is this separate?';
const draw = (id: string, partial: Parameters<typeof toolItem>[2] = {}) => toolItem(id, 'st-2', {
  name: 'mcp__atrium__draw_plan', summary: 'canvas: Rollout plan', input: { title: 'Rollout plan', spec: {} },
  result: '{"id":"v_plan01","revision":1} The user can see it on the canvas.', ...partial,
});

describe('canvas in the conversation and the side panel', () => {
  let detail: SessionDetail;
  let timeline: TimelineItem[];
  let restore = () => {};
  let push: (event: ServerEvent) => void = () => {};
  const get = vi.fn();
  const post = vi.fn();

  beforeEach(() => {
    resetSessionsForTests();
    resetOpenSessionForTests();
    resetCanvasForTests();
    localStorage.clear();
    detail = makeDetail({ entry: { title: 'Upload worker' } });
    timeline = [userItem('st-2', 'Plan the rollout'), draw('tool-draw'), textItem('m2:t0', 'st-2', 'I drew the plan.')];
    get.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('/timeline')) return timeline;
      return path === '/sessions' ? [detail.entry] : detail;
    });
    post.mockReset().mockResolvedValue({ uuid: 'sent-1' });
    restore = setApiForTests({ get: get as never, post: post as never });
    const handle: SocketHandle = {
      subscribe: vi.fn(), unsubscribe: vi.fn(), status: () => 'open', retry: vi.fn(), close: vi.fn(),
      onStatus: () => () => {}, onReconnect: () => () => {},
    };
    setSocketFactoryForTests((onEvent) => {
      push = onEvent;
      return handle;
    });
    startLive();
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    liveSocket()?.close();
    setSocketFactoryForTests(null);
    restore();
    vi.useRealTimers();
  });

  const id = () => detail.entry.id;
  const tab = (name: RegExp) => screen.getByRole('tab', { name });
  const selected = (name: RegExp) => tab(name).getAttribute('aria-selected') === 'true';

  async function show() {
    render(
      <MemoryRouter initialEntries={[`/s/${id()}`]}>
        <Routes><Route path="/s/:id" element={<SessionView />} /></Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: /Upload worker/ });
  }

  /** What the real CanvasPanel does with the event, then the event itself. */
  const arrive = (visual: ReturnType<typeof makeVisual>) => act(() => {
    canvasFor(id()).apply({ type: 'visual.changed', sessionId: id(), visual });
    push({ type: 'visual.changed', sessionId: id(), visual });
  });

  it('shows a canvas tool call as what Claude drew, and clicking it opens the Canvas on that visual', async () => {
    const user = userEvent.setup();
    await show();
    act(() => canvasFor(id()).hydrate([makeVisual(id(), 'v_other', 'Other'), makeVisual(id(), 'v_plan01', 'Rollout plan')]));
    expect(screen.queryByText(/mcp__atrium__/)).toBeNull();
    expect(screen.queryByText('canvas: Rollout plan')).toBeNull();
    const chip = screen.getByRole('button', { name: /Drew plan\W+Rollout plan/ });
    expect(selected(/Brief/)).toBe(true);
    await user.click(chip);
    expect(selected(/Canvas/)).toBe(true);
    expect(sessionSlice(id()).selectedId).toBe('v_plan01');
  });

  it('finds the visual by title when the call carries no id', async () => {
    const user = userEvent.setup();
    timeline = [userItem('st-2', 'Plan'), draw('tool-draw', { result: 'drawn' })];
    await show();
    act(() => canvasFor(id()).hydrate([makeVisual(id(), 'v_a', 'Other'), makeVisual(id(), 'v_b', 'Rollout plan')]));
    await user.click(screen.getByRole('button', { name: /Drew plan\W+Rollout plan/ }));
    expect(sessionSlice(id()).selectedId).toBe('v_b');
  });

  it('badges the Canvas tab and brings it forward when Claude draws while the Brief is showing', async () => {
    await show();
    act(() => canvasFor(id()).setVisible(false));
    await arrive(makeVisual(id(), 'v_new', 'Fresh plan'));
    expect(selected(/Canvas/)).toBe(true);
    expect(sessionSlice(id()).selectedId).toBe('v_new');
    expect(within(tab(/Canvas/)).getByText('1')).toBeTruthy();
  });

  it('does not switch for an owner edit, while typing, or within ten seconds of a manual tab choice', async () => {
    const user = userEvent.setup();
    await show();
    act(() => canvasFor(id()).setVisible(false));
    await arrive(makeVisual(id(), 'v_mine', 'Mine', { origin: 'owner' }));
    expect(selected(/Brief/)).toBe(true);

    await user.type(screen.getByRole('textbox', { name: 'Message Claude' }), 'half a thought');
    await arrive(makeVisual(id(), 'v_typing', 'While typing'));
    expect(selected(/Brief/)).toBe(true);
    expect(within(tab(/Canvas/)).getByText('1')).toBeTruthy();
    (document.activeElement as HTMLElement).blur();

    await user.click(tab(/Canvas/));
    await user.click(tab(/Brief/));
    await arrive(makeVisual(id(), 'v_soon', 'Too soon'));
    expect(selected(/Brief/)).toBe(true);

    const later = Date.now() + 11_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await arrive(makeVisual(id(), 'v_later', 'Later'));
    vi.restoreAllMocks();
    expect(selected(/Canvas/)).toBe(true);
  });

  it('still switches when the composer has focus but is empty, as it is right after sending', async () => {
    const user = userEvent.setup();
    await show();
    await user.type(screen.getByRole('textbox', { name: 'Message Claude' }), 'draw it{Enter}');
    await waitFor(() => expect((screen.getByRole('textbox', { name: 'Message Claude' }) as HTMLTextAreaElement).value).toBe(''));
    await arrive(makeVisual(id(), 'v_new', 'Fresh plan'));
    expect(selected(/Canvas/)).toBe(true);
  });

  it('on the Canvas tab, a visual drawn for the first time takes the place of the one showing; a redraw or unsent edits do not', async () => {
    const user = userEvent.setup();
    await show();
    act(() => canvasFor(id()).hydrate([makeVisual(id(), 'v_plan01', 'Rollout plan'), makeVisual(id(), 'v_other', 'Other')]));
    await user.click(tab(/Canvas/));
    act(() => canvasFor(id()).select('v_plan01'));
    await arrive(makeVisual(id(), 'v_other', 'Other', { revision: 2 }));
    expect(sessionSlice(id()).selectedId).toBe('v_plan01');
    await arrive(makeVisual(id(), 'v_new', 'Cache choice'));
    expect(sessionSlice(id()).selectedId).toBe('v_new');

    act(() => {
      canvasFor(id()).select('v_plan01');
      useCanvasStore.setState((state) => ({
        sessions: { ...state.sessions, [id()]: { ...sessionSlice(id()), pendingEdits: { v_plan01: 1 } } },
      }));
    });
    await arrive(makeVisual(id(), 'v_newer', 'Another'));
    expect(sessionSlice(id()).selectedId).toBe('v_plan01');
  });

  it('leaves a hidden panel hidden and puts the count on its control', async () => {
    const user = userEvent.setup();
    await show();
    act(() => canvasFor(id()).setVisible(false));
    await user.keyboard('\\');
    await arrive(makeVisual(id(), 'v_new', 'Fresh plan'));
    expect(screen.queryByRole('tab', { name: /Canvas/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show the side panel (1 new on the canvas)' })).toBeTruthy();
  });

  it('remembers a width per tab: the Canvas opens at 52% of the viewport', async () => {
    const user = userEvent.setup();
    await show();
    const root = document.querySelector<HTMLElement>('.ses');
    const width = () => root?.style.getPropertyValue('--panel-w');
    expect(width()).toBe('420px');
    await user.click(tab(/Canvas/));
    expect(width()).toBe(`${clampPanelWidth(window.innerWidth * 0.52, window.innerWidth, 'canvas')}px`);
    const resizer = screen.getByRole('separator', { name: 'Resize the side panel' });
    resizer.focus();
    const before = Number.parseInt(width() ?? '0', 10);
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(width()).toBe(`${before - 24}px`));
    await user.click(tab(/Brief/));
    expect(width()).toBe('420px');
    expect(JSON.parse(localStorage.getItem(PANEL_KEY) ?? '{}')).toMatchObject({ width: 420, canvasWidth: before - 24 });
  });

  it('names a canvas station by what the owner did, on the line and on its divider', async () => {
    const station = makeStation(2, { kind: 'canvas', prompt: ASK, label: '[canvas] On the diagram "Auth flow" (id v_3k2, revis…' });
    detail = makeDetail({ entry: detail.entry, brief: { stations: [makeStation(0), makeStation(1), station] } });
    timeline = [userItem('st-2', ASK, { kind: 'canvas' }), textItem('m2:t0', 'st-2', 'Because tokens outlive requests.')];
    await show();
    expect(within(screen.getByTestId('line')).getByText('Asked about Token service')).toBeTruthy();
    const turn = screen.getByRole('region', { name: 'Turn 3' });
    expect(within(turn).getByText('Asked about Token service')).toBeTruthy();
    expect(screen.queryByText(/\[canvas\]/)).toBeNull();
  });

  it('never lists a turn the owner watched as "since you left"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const running = makeStation(0, { seen: false, outcome: 'running' });
    detail = makeDetail({
      entry: { ...detail.entry, attention: 'working', running: { startedAt: 1, toolCalls: 0 } },
      brief: { stations: [running], delta: { fromStation: 0, stations: 1, files: [], errors: 0 } },
    });
    timeline = [userItem('st-0', 'Start')];
    await show();
    expect(screen.queryByText(/since you left/)).toBeNull();

    const done = { ...running, outcome: 'done' as const };
    await act(async () => {
      push({ type: 'sessions.changed', entries: [{ ...detail.entry, attention: 'quiet', running: undefined }], removed: [] });
      push({ type: 'brief.changed', sessionId: id(), brief: makeBrief({ sessionId: id(), stations: [done], delta: { fromStation: 0, stations: 1, files: [], errors: 0 } }) });
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/seen`, { stationUuid: 'st-0' });
    expect(screen.queryByText(/since you left/)).toBeNull();
    expect(useOpenSession.getState().deltaSnapshot).toBeNull();

    // a second turn, sent and finished while watching, is marked seen as it lands
    const next = makeStation(1, { seen: false });
    await act(async () => {
      push({ type: 'brief.changed', sessionId: id(), brief: makeBrief({ sessionId: id(), stations: [{ ...done, seen: true }, next], delta: { fromStation: 1, stations: 1, files: [], errors: 0 } }) });
    });
    expect(post).toHaveBeenCalledWith(`/sessions/${id()}/seen`, { stationUuid: 'st-1' });
    expect(screen.queryByText(/since you left/)).toBeNull();
  });
});

describe('conversation grouping for real transcripts', () => {
  const brief = makeBrief({ stations: [makeStation(0)] });
  const think = (id: string, text: string): TimelineItem => ({ type: 'thinking', id, stationUuid: 'st-0', at: 1, text });
  const show = (items: TimelineItem[]) =>
    render(<Conversation items={items} brief={brief} hasMore={false} loadingOlder={false} onLoadOlder={() => {}} />);

  it('hides empty thinking and merges consecutive thinking into one disclosure', async () => {
    const user = userEvent.setup();
    show([userItem('st-0', 'Go'), think('h0', ''), think('h1', 'first thought'), think('h2', '  '), think('h3', 'second thought'), textItem('a', 'st-0', 'Done.'), think('h4', '')]);
    const toggles = screen.getAllByRole('button', { name: 'Thought for a moment' });
    expect(toggles).toHaveLength(1);
    await user.click(toggles[0] as HTMLElement);
    expect(screen.getByText(/first thought\s+second thought/)).toBeTruthy();
  });

  it('keeps canvas calls out of tool runs', () => {
    const groups = groupItems([userItem('st-0', 'Go'), toolItem('t0', 'st-0'), draw('c0', { stationUuid: 'st-0' }), toolItem('t1', 'st-0')]);
    expect(groups[0]?.blocks.map((b) => b.kind)).toEqual(['prompt', 'tools', 'canvas', 'tools']);
  });

  it('says what a failed canvas call was and why, and words a running or untitled one', () => {
    show([
      userItem('st-0', 'Go'),
      draw('c0', { stationUuid: 'st-0', status: 'error', result: 'edges.0.to: no node with id "cache"' }),
      draw('c1', { stationUuid: 'st-0', status: 'running', result: undefined, name: 'mcp__atrium__draw_diagram', summary: 'canvas: Flow', input: { title: 'Flow' } }),
      draw('c2', { stationUuid: 'st-0', name: 'mcp__atrium__read_canvas', summary: 'canvas: read_canvas', input: {}, result: '[]' }),
      draw('c3', { stationUuid: 'st-0', name: 'mcp__atrium__update_visual', summary: 'canvas: update_visual', input: { id: 'v_x', spec: {} }, result: '{"id":"v_x","revision":2}' }),
    ]);
    expect(screen.getByText('Could not draw plan “Rollout plan”: edges.0.to: no node with id "cache"')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Drawing diagram\W+Flow/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read the canvas' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Updated visual' })).toBeTruthy();
  });
});

describe('model', () => {
  it('snapshots only turns that ran to an end unseen', () => {
    const stations = [makeStation(0), makeStation(1, { seen: false, files: ['a.ts'], outcome: 'error' }), makeStation(2, { seen: false, outcome: 'waiting', files: ['b.ts'] })];
    const delta = { fromStation: 1, stations: 2, files: ['a.ts', 'b.ts'], errors: 1 };
    expect(snapshotDelta(makeBrief({ stations, delta }))).toEqual({ fromStation: 1, stations: 1, files: ['a.ts'], errors: 1 });
    expect(snapshotDelta(makeBrief({ stations: stations.slice(0, 2), delta: { ...delta, stations: 1 } }))?.stations).toBe(1);
    expect(snapshotDelta(makeBrief({ delta: null }))).toBeNull();
  });

  it('labels canvas stations for the line, keeping a summary-written label when there is one', () => {
    const station = makeStation(0, { kind: 'canvas', prompt: ASK, label: '[canvas] On the…' });
    const brief = makeBrief({ stations: [station] });
    expect(stationLabel(station, brief)).toBe('Asked about Token service');
    expect(lineStations(brief, makeDetail().entry)[0]).toMatchObject({ label: 'Asked about Token service', prompt: 'why is this separate?' });
    expect(stationLabel(makeStation(0, { kind: 'canvas', prompt: '[canvas] hm', label: 'x' }), brief)).toBe('Canvas action');
  });

  it('sizes the panel per tab', () => {
    expect(panelWidth({ width: 420, canvasWidth: null, collapsed: false, tab: 'canvas' }, 1440)).toBe(749);
    expect(panelWidth({ width: 420, canvasWidth: null, collapsed: false, tab: 'canvas' }, 700)).toBe(420);
    expect(panelWidth({ width: 420, canvasWidth: 2000, collapsed: false, tab: 'canvas' }, 1440)).toBe(1060);
    expect(panelWidth({ width: 300, canvasWidth: 900, collapsed: false, tab: 'brief' }, 1440)).toBe(320);
  });
});

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagramSpec, ServerEvent, Visual } from '@shared/schema';
import { ApiError, setApiForTests } from '../api/client';
import { NOT_RUNNING_TEXT, applyCanvasEvent, resetCanvasForTests, unviewedCount } from '../state/canvas';
import { makeEntry } from '../test-fixtures';
import { ASK_PLACEHOLDER } from './AskPopover';
import { STARTERS } from './EmptyCanvas';
import { CanvasPanel } from './index';
import { installFlowDomStubs } from './test-dom';
import { SESSION_ID, diagramSpec, diagramVisual, makeVisual, optionsVisual, planVisual } from './test-visuals';

vi.mock('./diagram/layout', () => {
  // A grid either way: three across when drawn left to right, three down when drawn top to bottom.
  const grid = (spec: DiagramSpec, across: boolean) => ({
    nodes: spec.nodes.map((n, i) => {
      const [col, row] = [i % 3, Math.floor(i / 3)];
      return { id: n.id, x: (across ? col : row) * 240, y: (across ? row : col) * 120, width: 176, height: 56 };
    }),
    groups: [], edges: [],
  });
  return { layoutBoth: async (spec: DiagramSpec) => ({ LR: grid(spec, true), TB: grid(spec, false) }) };
});

/** The open session hands every event to the canvas store; the panel renders from the store. */
const emit = (event: ServerEvent) => act(() => applyCanvasEvent(event));
const changed = (visual: Visual): ServerEvent => ({ type: 'visual.changed', sessionId: visual.sessionId, visual });
const plate = (id: string) => document.querySelector<HTMLElement>(`[data-node-id="${id}"]`);
const feedbackPath = `/sessions/${SESSION_ID}/canvas/feedback`;

type Options = { visuals?: Visual[]; unreadable?: { id: string; raw: string }[]; live?: 'atrium' | 'external' | 'none' };
function show({ visuals = [diagramVisual()], unreadable = [], live: held = 'atrium' }: Options = {}) {
  const onSend = vi.fn();
  const onFork = vi.fn();
  render(
    <CanvasPanel
      sessionId={SESSION_ID} entry={makeEntry({ id: SESSION_ID, live: held })}
      visuals={visuals} unreadableVisuals={unreadable} onSend={onSend} onFork={onFork}
    />,
  );
  return { onSend, onFork, user: userEvent.setup() };
}

const withLabel = (id: string, label: string): DiagramSpec => ({
  ...diagramSpec, nodes: diagramSpec.nodes.map((n) => (n.id === id ? { ...n, label } : n)),
});

describe('CanvasPanel', () => {
  let restore = () => {};
  beforeAll(() => installFlowDomStubs());
  beforeEach(() => {
    resetCanvasForTests();
  });
  afterEach(() => restore());

  it('the visual menu deletes the selected visual after an inline confirm, never a browser dialog', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const del = vi.fn(async () => [planVisual()]);
    restore = setApiForTests({ delete: del as never });
    const { user } = show({ visuals: [diagramVisual(), planVisual()] });
    await user.click(screen.getByRole('button', { name: 'Visual actions' }));
    await user.click(screen.getByRole('button', { name: /Delete/ }));
    expect(del).not.toHaveBeenCalled();
    const confirm = screen.getByRole('group', { name: 'Confirm delete' });
    expect(confirm).toHaveTextContent(diagramVisual().title);
    await user.click(within(confirm).getByRole('button', { name: 'Delete visual' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith(`/sessions/${SESSION_ID}/visuals/v_diagram`));
    await waitFor(() => expect(screen.queryByRole('tab', { name: new RegExp(diagramVisual().title) })).toBeNull());
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('cancelling the delete confirm keeps the visual', async () => {
    const del = vi.fn(async () => []);
    restore = setApiForTests({ delete: del as never });
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'Visual actions' }));
    await user.click(screen.getByRole('button', { name: /Delete/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: 'Confirm delete' })).toBeNull();
    expect(del).not.toHaveBeenCalled();
  });

  it('tabs list visuals and mark the ones not yet looked at', async () => {
    show({ visuals: [diagramVisual(), planVisual()] });
    const tabs = within(screen.getByRole('tablist', { name: 'Visuals' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent?.replace(', updated since you looked', ''))).toEqual(['Diagram: Auth flow', 'Plan: Build plan']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    // The diagram is on the stage; the plan has never been shown in this browser.
    expect(tabs[0]!.querySelector('[data-unviewed]')).toBeNull();
    expect(tabs[1]!.querySelector('[data-unviewed]')).not.toBeNull();
    expect(unviewedCount(SESSION_ID)).toBe(1);

    await userEvent.click(tabs[1]!);
    expect(document.querySelector('[data-unviewed]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Build plan' })).toBeInTheDocument();

    emit(changed(diagramVisual({ revision: 2 })));
    expect(within(tabs[0]!).getByText(/updated since you looked/)).toBeInTheDocument();
    expect(unviewedCount(SESSION_ID)).toBe(1);
    await userEvent.click(tabs[0]!);
    expect(unviewedCount(SESSION_ID)).toBe(0);
  });

  it('visual.removed takes the visual off the canvas and moves the selection', async () => {
    show({ visuals: [diagramVisual(), planVisual()] });
    emit({ type: 'visual.removed', sessionId: SESSION_ID, visualId: 'v_diagram' });
    expect(screen.queryByRole('tab', { name: /Auth flow/ })).toBeNull();
    expect(screen.getByRole('tab', { name: /Build plan/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Build plan' })).toBeInTheDocument();
    emit({ type: 'visual.removed', sessionId: SESSION_ID, visualId: 'v_plan' });
    expect(screen.queryByRole('tablist', { name: 'Visuals' })).toBeNull();
  });

  it('shows the title, revision and who made the latest revision', async () => {
    show({ visuals: [diagramVisual({ revision: 7 })] });
    const strip = screen.getByRole('heading', { name: 'Auth flow' }).closest('header')!;
    expect(strip).toHaveTextContent('revision 7');
    expect(strip).toHaveTextContent('by Claude');
    emit(changed(diagramVisual({ revision: 8, origin: 'owner' })));
    expect(strip).toHaveTextContent('revision 8');
    expect(strip).toHaveTextContent('edited by you');
  });

  it('visual.changed for the selected visual updates the stage and shows a change note listing an added node', async () => {
    const { user } = show();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    const next: DiagramSpec = {
      ...withLabel('db', 'Postgres'),
      nodes: [...withLabel('db', 'Postgres').nodes.filter((n) => n.id !== 'web'), { id: 'limiter', label: 'Rate limiter', kind: 'service' }],
      edges: diagramSpec.edges.filter((e) => e.from !== 'web'),
    };
    emit(changed(diagramVisual({ spec: next, agentSpec: next, previous: diagramSpec, revision: 4 })));

    await waitFor(() => expect(plate('limiter')).not.toBeNull());
    expect(plate('limiter')).toHaveAttribute('data-change', 'added');
    expect(plate('db')).toHaveAttribute('data-change', 'changed');
    expect(plate('gateway')).not.toHaveAttribute('data-change');
    expect(plate('web')).toBeNull();

    const note = screen.getByText('Claude updated this').closest('.change-note') as HTMLElement;
    expect(note).toHaveTextContent('Claude updated this·revision 4·added 1, changed 1, removed 2');
    await user.click(within(note).getByRole('button', { name: /Claude updated this/ }));
    expect(within(note).getByText('added node "Rate limiter"')).toBeVisible();
    expect(within(note).getByText('removed node "Web client"')).toBeVisible();

    await user.click(within(note).getByRole('button', { name: 'Dismiss change note' }));
    expect(screen.queryByText('Claude updated this')).toBeNull();
    expect(plate('limiter')).not.toHaveAttribute('data-change');
  });

  it('ignores visual.changed for another session', async () => {
    show();
    emit(changed({ ...planVisual(), sessionId: 'another-session' }));
    expect(screen.getAllByRole('tab')).toHaveLength(1);
  });

  it('selecting a node and submitting text asks about that node, then confirms', async () => {
    const post = vi.fn(async () => ({ uuid: 'u1' }));
    restore = setApiForTests({ post: post as never });
    const { user } = show();
    await waitFor(() => expect(plate('gateway')).not.toBeNull());
    await user.click(plate('gateway')!);

    const dialog = await screen.findByRole('dialog', { name: 'About Gateway' });
    expect(dialog).toHaveTextContent('Terminates TLS and routes requests.');
    expect(plate('gateway')).toHaveAttribute('data-selected', 'true');
    await user.type(within(dialog).getByPlaceholderText(ASK_PLACEHOLDER), 'why is this separate?{Enter}');

    expect(post).toHaveBeenCalledWith(feedbackPath, {
      visualId: 'v_diagram', action: { type: 'ask', target: { kind: 'node', id: 'gateway' }, text: 'why is this separate?' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Sent to Claude');
  });

  it('Escape closes the ask popover', async () => {
    const { user } = show();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    await user.click(plate('db')!);
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(plate('db')).not.toHaveAttribute('data-selected');
  });

  it('rename commits a spec with the new label, the edit bar counts it, and Send posts send_edits', async () => {
    const put = vi.fn(async (_path: string, body?: unknown) =>
      diagramVisual({ spec: (body as { spec: DiagramSpec }).spec, revision: 2, origin: 'owner', previous: diagramSpec }));
    const post = vi.fn(async () => ({ uuid: 'u2' }));
    restore = setApiForTests({ put: put as never, post: post as never });
    const { user } = show();
    await waitFor(() => expect(plate('db')).not.toBeNull());

    await user.dblClick(within(plate('db')!).getByText('DB'));
    const field = await screen.findByRole('textbox', { name: 'Rename DB' });
    await user.clear(field);
    await user.type(field, 'Postgres{Enter}');

    expect(put).toHaveBeenCalledWith(`/sessions/${SESSION_ID}/visuals/v_diagram`, { spec: withLabel('db', 'Postgres'), baseRevision: 1 });
    expect(await screen.findByText('1 change not sent')).toBeInTheDocument();
    expect(screen.getByText('renamed node "DB" to "Postgres"')).toBeInTheDocument();
    expect(within(plate('db')!).getByText('Postgres')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send to Claude' }));
    expect(post).toHaveBeenCalledWith(feedbackPath, { visualId: 'v_diagram', action: { type: 'send_edits' } });
    await waitFor(() => expect(screen.queryByText('1 change not sent')).toBeNull());
  });

  it('a 409 on PUT replaces the local visual and shows the conflict line', async () => {
    const theirs = diagramVisual({ spec: withLabel('db', 'Aurora'), agentSpec: withLabel('db', 'Aurora'), revision: 5 });
    restore = setApiForTests({
      put: vi.fn(async () => {
        throw new ApiError({ code: 'conflict', message: 'stale', status: 409, data: theirs });
      }),
    });
    const { user } = show();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    await user.dblClick(within(plate('db')!).getByText('DB'));
    await user.type(await screen.findByRole('textbox', { name: 'Rename DB' }), '2{Enter}');

    expect(await screen.findByText('Claude updated this while you were editing')).toBeInTheDocument();
    expect(within(plate('db')!).getByText('Aurora')).toBeInTheDocument();
    expect(screen.queryByText(/not sent/)).toBeNull();
  });

  it('long labels truncate', async () => {
    const long = 'L'.repeat(400);
    show({ visuals: [diagramVisual({ spec: withLabel('db', long) })] });
    await waitFor(() => expect(plate('db')).not.toBeNull());
    const label = within(plate('db')!).getByText(long);
    expect(label).toHaveClass('plate__label--clamp');
    expect(label).toHaveAttribute('title', long);
  });

  it('read-only mode renders no ask field and says why', async () => {
    const { user, onFork } = show({ live: 'external' });
    expect(screen.getByText(/View only\. This session isn't running in Atrium/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask about this' })).toBeNull();
    await waitFor(() => expect(plate('gateway')).not.toBeNull());
    await user.click(plate('gateway')!);
    const dialog = await screen.findByRole('dialog', { name: 'About Gateway' });
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Rename' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.dblClick(within(plate('gateway')!).getByText('Gateway'));
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continue as a fork' }));
    expect(onFork).toHaveBeenCalled();
  });

  it('the empty canvas offers three starters that send through onSend', async () => {
    const { user, onSend } = show({ visuals: [] });
    const starters = within(screen.getByRole('list', { name: 'Ask Claude to draw' })).getAllByRole('button');
    expect(starters).toHaveLength(3);
    for (const button of starters) await user.click(button);
    expect(onSend.mock.calls.map((c) => c[0])).toEqual([
      "Map this project's architecture on the canvas.",
      "Show on the canvas how data flows through what we're working on.",
      'Lay out the plan as steps on the canvas.',
    ]);
    expect(STARTERS.map((s) => s.text)).toEqual(onSend.mock.calls.map((c) => c[0]));
    expect(screen.getByRole('status')).toHaveTextContent('Sent to Claude');
  });

  it('the empty canvas of an observed session offers a fork instead', async () => {
    const { user, onFork } = show({ visuals: [], live: 'external' });
    expect(screen.getByText('The canvas is available for sessions running in Atrium')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Ask Claude to draw' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continue as a fork' }));
    expect(onFork).toHaveBeenCalled();
  });

  it('unreadable visuals and kinds that are not built yet are shown, never a blank stage', async () => {
    const sequence = makeVisual('v_seq', { kind: 'sequence', spec: { participants: [{ id: 'a', label: 'Client' }], steps: [] } }, { title: 'Login' });
    const { user } = show({ visuals: [sequence], unreadable: [{ id: 'v_bad', raw: '{"kind":"diagram","spec":' }] });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Sequence: Login', 'Unreadable']);
    expect(screen.getByText('Client')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Unreadable' }));
    expect(screen.getByText('{"kind":"diagram","spec":')).toBeInTheDocument();
  });

  it('says so when the session is not running', async () => {
    restore = setApiForTests({
      post: vi.fn(async () => {
        throw new ApiError({ code: 'not_running', message: 'no driver', status: 409 });
      }),
    });
    const { user } = show({ visuals: [optionsVisual()] });
    await user.click(screen.getByRole('button', { name: 'Choose Redis' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(NOT_RUNNING_TEXT);
    expect(screen.queryByText('Chosen')).toBeNull();
  });
});

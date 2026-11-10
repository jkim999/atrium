import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DiagramSpec, MAX_EDGES, MAX_NODES, type Visual } from '@shared/schema';
import { setApiForTests } from '../../api/client';
import { resetCanvasForTests } from '../../state/canvas';
import { makeEntry } from '../../test-fixtures';
import { CanvasPanel } from '../index';
import { installFlowDomStubs } from '../test-dom';
import { SESSION_ID, diagramSpec, diagramVisual, planVisual } from '../test-visuals';
import {
  EDGE_LIMIT_TEXT, NODE_LIMIT_TEXT, addNode, connect, deleteEdge, deleteNode, newNodeId, setEdgeLabel, setKind,
} from './edits';

vi.mock('../../state/live', () => ({ onServerEvent: () => () => {} }));
vi.mock('./layout', () => {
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

const plate = (id: string) => document.querySelector<HTMLElement>(`[data-node-id="${id}"]`);
const putPath = `/sessions/${SESSION_ID}/visuals/v_diagram`;
const many = (count: number): DiagramSpec => ({
  direction: 'LR', groups: [], edges: [],
  nodes: Array.from({ length: count }, (_, i) => ({ id: `n${i}`, label: `Node ${i}`, kind: 'service' as const })),
});

/** A server that accepts every edit and feedback post, moving the revision as the real one does. */
function acceptingApi(start: Visual) {
  let current = start;
  const put = vi.fn(async (_path: string, body?: unknown) => {
    const { spec, positions } = body as { spec: DiagramSpec; positions?: Visual['positions'] };
    current = { ...current, spec, positions: positions ?? current.positions, revision: current.revision + 1, origin: 'owner' } as Visual;
    return current;
  });
  const post = vi.fn(async () => {
    current = { ...current, agentSpec: current.spec } as Visual;
    return { uuid: 'u', visual: current };
  });
  return { put, post, restore: setApiForTests({ put: put as never, post: post as never }) };
}
const sentSpec = (put: ReturnType<typeof acceptingApi>['put'], call = -1): DiagramSpec =>
  (put.mock.calls.at(call)![1] as { spec: DiagramSpec }).spec;

async function editing(visual: Visual = diagramVisual(), live: 'atrium' | 'external' = 'atrium') {
  render(
    <CanvasPanel
      sessionId={SESSION_ID} entry={makeEntry({ id: SESSION_ID, live })}
      visuals={[visual]} unreadableVisuals={[]} onSend={vi.fn()} onFork={vi.fn()}
    />,
  );
  const user = userEvent.setup();
  const toggle = screen.queryByRole('button', { name: 'Edit' });
  if (toggle) await user.click(toggle);
  return user;
}

describe('diagram edits (pure)', () => {
  it('newNodeId is n_ plus four base-36 characters and avoids ids in use', () => {
    expect(newNodeId(diagramSpec)).toMatch(/^n_[0-9a-z]{4}$/);
    const rolls = [0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5];
    const taken: DiagramSpec = { ...diagramSpec, nodes: [...diagramSpec.nodes, { id: 'n_0000', label: 'x', kind: 'note' }] };
    expect(newNodeId(taken, () => rolls.shift() ?? 0.9)).toBe('n_iiii');
  });

  it('addNode appends a service node called "New node", and refuses the 61st', () => {
    expect(addNode(diagramSpec, 'n_abcd').spec?.nodes.at(-1)).toEqual({ id: 'n_abcd', label: 'New node', kind: 'service' });
    expect(addNode(many(MAX_NODES), 'n_abcd')).toEqual({ refused: NODE_LIMIT_TEXT });
    expect(NODE_LIMIT_TEXT).toBe('A diagram can hold 60 nodes');
  });

  it('connect adds a data edge with the id a->b, and refuses duplicates, self-loops and the 121st', () => {
    expect(connect(diagramSpec, 'web', 'db').spec?.edges.at(-1)).toEqual({ id: 'web->db', from: 'web', to: 'db', kind: 'data' });
    expect(connect(diagramSpec, 'web', 'gateway').refused).toBe('Those two are already connected');
    expect(connect(diagramSpec, 'web', 'web').refused).toBeDefined();
    expect(connect(diagramSpec, 'web', 'gone').refused).toBeDefined();
    const full: DiagramSpec = {
      ...many(MAX_NODES),
      edges: Array.from({ length: MAX_EDGES }, (_, i) => ({ id: `e${i}`, from: `n${i % 50}`, to: `n${50 + (i % 9)}`, kind: 'data' as const })),
    };
    expect(connect(full, 'n59', 'n0')).toEqual({ refused: EDGE_LIMIT_TEXT });
  });

  it('deleteNode removes its edges; deleteEdge, setKind and setEdgeLabel touch only their target', () => {
    const without = deleteNode(diagramSpec, 'gateway');
    expect(without.nodes.map((n) => n.id)).toEqual(['web', 'db']);
    expect(without.edges).toEqual([]);
    expect(deleteEdge(diagramSpec, 'gateway->db').edges.map((e) => e.id)).toEqual(['web->gateway']);
    expect(setKind(diagramSpec, 'db', 'queue').nodes.map((n) => n.kind)).toEqual(['client', 'service', 'queue']);
    expect(setEdgeLabel(diagramSpec, 'gateway->db', 'rows').edges[1]).toMatchObject({ label: 'rows' });
    expect('label' in setEdgeLabel(diagramSpec, 'web->gateway', '').edges[0]!).toBe(false);
    expect(diagramSpec.edges).toHaveLength(2);
  });
});

describe('diagram edit mode', () => {
  let restore = () => {};
  beforeAll(() => installFlowDomStubs());
  beforeEach(() => resetCanvasForTests());
  afterEach(() => restore());

  it('is off by default; the toggle is in the title strip and only on diagrams the owner can edit', async () => {
    const user = await editing();
    const toggle = screen.getByRole('button', { name: 'Edit' });
    expect(toggle.closest('.title-strip')).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('toolbar', { name: 'Edit diagram' })).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('toolbar', { name: 'Edit diagram' })).toBeNull();
  });

  it('offers no Edit toggle on a view-only diagram', async () => {
    await editing(diagramVisual(), 'external');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('offers no Edit toggle on another kind', async () => {
    await editing(planVisual());
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('Add node sends a spec with one more node, counts one unsent change and focuses its label', async () => {
    const api = acceptingApi(diagramVisual());
    restore = api.restore;
    const user = await editing();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    await user.click(screen.getByRole('button', { name: 'Add node' }));

    expect(api.put).toHaveBeenCalledTimes(1);
    const sent = sentSpec(api.put);
    expect(sent.nodes).toHaveLength(diagramSpec.nodes.length + 1);
    const added = sent.nodes.at(-1)!;
    expect(added).toMatchObject({ label: 'New node', kind: 'service' });
    expect(added.id).toMatch(/^n_[0-9a-z]{4}$/);
    const positions = (api.put.mock.calls[0]![1] as { positions: Record<string, unknown> }).positions;
    expect(Object.keys(positions).sort()).toEqual([...diagramSpec.nodes.map((n) => n.id), added.id].sort());

    expect(await screen.findByText('1 change not sent')).toBeInTheDocument();
    expect(await screen.findByRole('textbox', { name: 'Rename New node' })).toHaveFocus();
  });

  it('picking a node and pressing Delete removes it and its edges; ⌘Z restores them', async () => {
    const api = acceptingApi(diagramVisual());
    restore = api.restore;
    const user = await editing();
    await waitFor(() => expect(plate('gateway')).not.toBeNull());
    await user.click(plate('gateway')!);
    expect(screen.queryByRole('dialog')).toBeNull(); // in edit mode a click picks; it does not ask
    expect(plate('gateway')).toHaveAttribute('data-selected', 'true');
    await user.keyboard('{Delete}');

    expect(sentSpec(api.put).nodes.map((n) => n.id)).toEqual(['web', 'db']);
    expect(sentSpec(api.put).edges).toEqual([]);
    await waitFor(() => expect(plate('gateway')).toBeNull());
    expect(await screen.findByText('3 changes not sent')).toBeInTheDocument();

    await user.keyboard('{Meta>}z{/Meta}');
    expect(sentSpec(api.put)).toEqual(diagramSpec);
    await waitFor(() => expect(plate('gateway')).not.toBeNull());
    await waitFor(() => expect(screen.queryByText(/not sent/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  it('the toolbar deletes and undoes too, and the kind picker changes the picked node', async () => {
    const api = acceptingApi(diagramVisual());
    restore = api.restore;
    const user = await editing();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    await user.click(plate('db')!);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Kind of DB' }), 'queue');
    expect(sentSpec(api.put).nodes.find((n) => n.id === 'db')).toMatchObject({ kind: 'queue' });
    await waitFor(() => expect(plate('db')).toHaveAttribute('data-kind', 'queue'));

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(sentSpec(api.put).nodes.map((n) => n.id)).toEqual(['web', 'gateway']);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(sentSpec(api.put).nodes.find((n) => n.id === 'db')).toMatchObject({ kind: 'queue' });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(sentSpec(api.put)).toEqual(diagramSpec);
  });

  it('the 61st node is refused with a message and nothing is sent', async () => {
    const full = many(MAX_NODES);
    const api = acceptingApi(diagramVisual({ spec: full, agentSpec: full }));
    restore = api.restore;
    const user = await editing(diagramVisual({ spec: full, agentSpec: full }));
    await waitFor(() => expect(plate('n0')).not.toBeNull());
    await user.click(screen.getByRole('button', { name: 'Add node' }));
    expect(within(screen.getByRole('toolbar', { name: 'Edit diagram' }).parentElement!).getByRole('status')).toHaveTextContent('A diagram can hold 60 nodes');
    expect(api.put).not.toHaveBeenCalled();
    expect(screen.queryByText(/not sent/)).toBeNull();
  });

  it('after Send to Claude edit mode stays on and there is nothing left to undo', async () => {
    const api = acceptingApi(diagramVisual());
    restore = api.restore;
    const user = await editing();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    await user.click(plate('db')!);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    await user.click(await screen.findByRole('button', { name: 'Send to Claude' }));
    await waitFor(() => expect(screen.queryByText(/not sent/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    const before = api.put.mock.calls.length;
    await user.keyboard('{Meta>}z{/Meta}');
    expect(api.put.mock.calls.length).toBe(before);
  });

  it('after Discard edit mode stays on and the undo stack is empty', async () => {
    const api = acceptingApi(diagramVisual());
    restore = api.restore;
    const user = await editing();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    await user.click(plate('db')!);
    await user.keyboard('{Backspace}');
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(sentSpec(api.put)).toEqual(diagramSpec);
    await waitFor(() => expect(plate('db')).not.toBeNull());
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  it('typing in a field never deletes the picked node', async () => {
    const api = acceptingApi(diagramVisual());
    restore = api.restore;
    const user = await editing();
    await waitFor(() => expect(plate('db')).not.toBeNull());
    await user.dblClick(within(plate('db')!).getByText('DB'));
    const field = await screen.findByRole('textbox', { name: 'Rename DB' });
    await user.type(field, '{Backspace}{Backspace}Store{Enter}');
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(sentSpec(api.put).nodes.find((n) => n.id === 'db')).toMatchObject({ label: 'Store' });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagramSpec, Visual } from '@shared/schema';
import { ApiError, setApiForTests } from '../api/client';
import { SESSION_ID, diagramSpec, diagramVisual, optionsVisual, planVisual } from '../canvas/test-visuals';
import { NOT_RUNNING_TEXT, canvasFor, resetCanvasForTests, sessionSlice, unviewedCount, useCanvasStore } from './canvas';
import { missedVisuals } from './missed-visuals';
import { VIEWED_KEY, forgetSessions, markViewed, pruneViewed } from './viewed-visuals';

const S = SESSION_ID;
const slice = () => sessionSlice(S);
const canvas = () => canvasFor(S);
const renamed: DiagramSpec = {
  ...diagramSpec,
  nodes: diagramSpec.nodes.map((n) => (n.id === 'db' ? { ...n, label: 'Postgres' } : n)),
};
const changed = (visual: Visual) => ({ type: 'visual.changed' as const, sessionId: visual.sessionId, visual });

describe('canvas store', () => {
  let restore = () => {};
  beforeEach(() => {
    resetCanvasForTests();
    canvas().setVisible(true);
  });
  afterEach(() => restore());

  it('hydrate lists visuals in order and selects the first', () => {
    canvas().hydrate([diagramVisual(), planVisual()], [{ id: 'v_bad', raw: '{' }]);
    expect(slice().order).toEqual(['v_diagram', 'v_plan']);
    expect(slice().selectedId).toBe('v_diagram');
    expect(slice().unreadable).toEqual([{ id: 'v_bad', raw: '{' }]);
  });

  it('hydrating again keeps the newer revision and the selection', () => {
    canvas().hydrate([diagramVisual(), planVisual()]);
    canvas().select('v_plan');
    canvas().apply(changed(diagramVisual({ revision: 3 })));
    canvas().hydrate([diagramVisual({ revision: 2 }), planVisual()]);
    expect(slice().visuals.v_diagram?.revision).toBe(3);
    expect(slice().selectedId).toBe('v_plan');
  });

  it('apply ignores other sessions and older revisions', () => {
    canvas().hydrate([diagramVisual({ revision: 4 })]);
    canvas().apply(changed({ ...diagramVisual({ revision: 9 }), sessionId: 'someone-else' }));
    canvas().apply(changed(diagramVisual({ revision: 2, title: 'stale' })));
    expect(slice().visuals.v_diagram?.revision).toBe(4);
    expect(sessionSlice('someone-else').order).toEqual([]);
  });

  it('an agent update to a visual that is not selected marks it unviewed until selected', () => {
    canvas().hydrate([diagramVisual(), planVisual()]);
    canvas().select('v_plan');
    canvas().select('v_diagram');
    expect(unviewedCount(S)).toBe(0);
    canvas().apply(changed(planVisual({ revision: 2 })));
    expect([...slice().unviewed]).toEqual(['v_plan']);
    expect(unviewedCount(S)).toBe(1);
    canvas().select('v_plan');
    expect(unviewedCount(S)).toBe(0);
  });

  it('an update while the canvas is not showing marks even the selected visual unviewed', () => {
    canvas().hydrate([diagramVisual()]);
    canvas().setVisible(false);
    canvas().apply(changed(diagramVisual({ revision: 2 })));
    expect(unviewedCount(S)).toBe(1);
    canvas().setVisible(true);
    expect(unviewedCount(S)).toBe(0);
  });

  it('a new visual is appended, and selected only when nothing was', () => {
    canvas().apply(changed(diagramVisual()));
    expect(slice().selectedId).toBe('v_diagram');
    canvas().apply(changed(optionsVisual()));
    expect(slice().order).toEqual(['v_diagram', 'v_options']);
    expect(slice().selectedId).toBe('v_diagram');
  });

  it('editSpec PUTs with baseRevision, shows the edit at once and counts pending edits', async () => {
    const saved = diagramVisual({ spec: renamed, revision: 2, origin: 'owner', previous: diagramSpec });
    const put = vi.fn(async () => saved);
    restore = setApiForTests({ put: put as never });
    canvas().hydrate([diagramVisual()]);
    const done = canvas().editSpec('v_diagram', renamed);
    expect((slice().visuals.v_diagram?.spec as DiagramSpec).nodes[2]?.label).toBe('Postgres');
    expect(slice().pendingEdits.v_diagram).toBe(1);
    await done;
    expect(put).toHaveBeenCalledWith(`/sessions/${S}/visuals/v_diagram`, { spec: renamed, baseRevision: 1 });
    expect(slice().visuals.v_diagram?.revision).toBe(2);
  });

  it('two quick edits are sent in order, the second on the revision the first returned', async () => {
    let revision = 1;
    const put = vi.fn(async (_path: string, body?: unknown) => {
      revision += 1;
      return diagramVisual({ spec: (body as { spec: DiagramSpec }).spec, revision, origin: 'owner' });
    });
    restore = setApiForTests({ put: put as never });
    canvas().hydrate([diagramVisual()]);
    const first = canvas().editSpec('v_diagram', renamed);
    const second = canvas().editSpec('v_diagram', diagramSpec, { web: { x: 5, y: 6 } });
    await Promise.all([first, second]);
    expect(put.mock.calls.map((c) => (c[1] as { baseRevision: number }).baseRevision)).toEqual([1, 2]);
    expect(slice().visuals.v_diagram?.revision).toBe(3);
    expect(slice().pendingEdits.v_diagram).toBe(0);
  });

  it('a 409 replaces the local visual with the server one and says so', async () => {
    const theirs = diagramVisual({ revision: 5, title: 'Auth flow v2' });
    restore = setApiForTests({
      put: vi.fn(async () => {
        throw new ApiError({ code: 'conflict', message: 'stale', status: 409, data: theirs });
      }),
    });
    canvas().hydrate([diagramVisual()]);
    await canvas().editSpec('v_diagram', renamed);
    expect(slice().visuals.v_diagram).toEqual(theirs);
    expect(slice().notice).toMatchObject({ tone: 'conflict', text: 'Claude updated this while you were editing' });
  });

  it('a failed PUT restores the last version the server confirmed and reports the error', async () => {
    restore = setApiForTests({
      put: vi.fn(async () => {
        throw new ApiError({ code: 'network', message: "Can't reach Atrium's server.", status: 0 });
      }),
    });
    canvas().hydrate([diagramVisual()]);
    await canvas().editSpec('v_diagram', renamed);
    expect(slice().visuals.v_diagram?.spec).toEqual(diagramSpec);
    expect(slice().notice).toMatchObject({ tone: 'error', text: "Can't reach Atrium's server." });
  });

  it('ask, choose and approvePlan post canvas feedback and confirm', async () => {
    const post = vi.fn(async () => ({ uuid: 'u1' }));
    restore = setApiForTests({ post: post as never });
    canvas().hydrate([diagramVisual(), optionsVisual(), planVisual()]);
    expect(await canvas().ask('v_diagram', { kind: 'node', id: 'db' }, 'why?')).toBe(true);
    await canvas().choose('v_options', 'pg', 'durable');
    await canvas().approvePlan('v_plan');
    const path = `/sessions/${S}/canvas/feedback`;
    expect(post.mock.calls).toEqual([
      [path, { visualId: 'v_diagram', action: { type: 'ask', target: { kind: 'node', id: 'db' }, text: 'why?' } }],
      [path, { visualId: 'v_options', action: { type: 'choose', optionId: 'pg', note: 'durable' } }],
      [path, { visualId: 'v_plan', action: { type: 'approve_plan' } }],
    ]);
    expect(slice().notice).toMatchObject({ tone: 'sent', text: 'Sent to Claude' });
    expect((slice().visuals.v_options?.spec as { chosen?: string }).chosen).toBe('pg');
    expect(slice().pendingEdits.v_options).toBe(0);
  });

  it('not_running is reported in plain words', async () => {
    restore = setApiForTests({
      post: vi.fn(async () => {
        throw new ApiError({ code: 'not_running', message: 'no driver', status: 409 });
      }),
    });
    canvas().hydrate([diagramVisual()]);
    expect(await canvas().ask('v_diagram', { kind: 'visual' }, 'hello')).toBe(false);
    expect(slice().notice).toMatchObject({ tone: 'error', text: NOT_RUNNING_TEXT });
  });

  it('sendEdits posts send_edits and clears the pending count', async () => {
    const post = vi.fn(async () => ({ uuid: 'u2' }));
    restore = setApiForTests({ post: post as never });
    canvas().hydrate([diagramVisual({ spec: renamed, revision: 2, origin: 'owner' })]);
    expect(slice().pendingEdits.v_diagram).toBe(1);
    await canvas().sendEdits('v_diagram');
    expect(post).toHaveBeenCalledWith(`/sessions/${S}/canvas/feedback`, { visualId: 'v_diagram', action: { type: 'send_edits' } });
    expect(slice().pendingEdits.v_diagram).toBe(0);
  });

  it('discardEdits PUTs the agent spec back', async () => {
    const put = vi.fn(async () => diagramVisual({ revision: 3, origin: 'owner' }));
    restore = setApiForTests({ put: put as never });
    canvas().hydrate([diagramVisual({ spec: renamed, revision: 2, origin: 'owner' })]);
    await canvas().discardEdits('v_diagram');
    expect(put).toHaveBeenCalledWith(`/sessions/${S}/visuals/v_diagram`, { spec: diagramSpec, baseRevision: 2 });
    expect(slice().pendingEdits.v_diagram).toBe(0);
  });

  it('dismissChange hides the change marks for that revision only', () => {
    canvas().hydrate([diagramVisual({ revision: 2, previous: diagramSpec })]);
    canvas().dismissChange('v_diagram');
    expect(slice().dismissed.v_diagram).toBe(2);
  });

  it('takes the visual the server returns with feedback as the confirmed version', async () => {
    const settled = diagramVisual({ spec: renamed, agentSpec: renamed, revision: 2, origin: 'owner' });
    restore = setApiForTests({ post: vi.fn(async () => ({ uuid: 'u', visual: settled })) as never });
    canvas().hydrate([diagramVisual({ spec: renamed, revision: 2, origin: 'owner' })]);
    await canvas().sendEdits('v_diagram');
    expect(slice().visuals.v_diagram).toEqual(settled);
    expect(slice().confirmed.v_diagram).toEqual(settled);
  });

  it('a position-only save keeps the revision the server keeps', async () => {
    const put = vi.fn(async (_path: string, body?: unknown) => diagramVisual({ positions: (body as { positions: never }).positions }));
    restore = setApiForTests({ put: put as never });
    canvas().hydrate([diagramVisual()]);
    await canvas().editSpec('v_diagram', diagramSpec, { db: { x: 9, y: 9 } });
    expect(slice().visuals.v_diagram).toMatchObject({ revision: 1, origin: 'agent', positions: { db: { x: 9, y: 9 } } });
    expect(slice().pendingEdits.v_diagram).toBe(0);
  });

  it('says so when Claude redraws a visual that had unsent edits', () => {
    canvas().hydrate([diagramVisual({ spec: renamed, revision: 2, origin: 'owner' })]);
    canvas().apply(changed(diagramVisual({ revision: 3 })));
    expect(slice().visuals.v_diagram?.revision).toBe(3);
    expect(slice().notice).toMatchObject({ tone: 'conflict', text: 'Claude updated this while you were editing' });
  });

  it('stays quiet when Claude redraws a visual with nothing unsent', () => {
    canvas().hydrate([diagramVisual()]);
    canvas().apply(changed(diagramVisual({ revision: 2 })));
    expect(slice().notice).toBeNull();
  });
});

describe('viewed revisions: a visual the owner has not seen is always signalled', () => {
  beforeEach(() => resetCanvasForTests());
  const stored = () => JSON.parse(localStorage.getItem(VIEWED_KEY) ?? '{}') as Record<string, Record<string, number>>;

  it('a visual that came with the session detail is unviewed until it is on screen', () => {
    canvas().hydrate([diagramVisual(), planVisual()]);
    expect([...slice().unviewed]).toEqual(['v_diagram', 'v_plan']);
    canvas().setVisible(true);
    expect([...slice().unviewed]).toEqual(['v_plan']);
    expect(stored()).toEqual({ [S]: { v_diagram: 1 } });
    canvas().select('v_plan');
    expect(unviewedCount(S)).toBe(0);
    expect(stored()).toEqual({ [S]: { v_diagram: 1, v_plan: 1 } });
  });

  it('remembers across a reload: only a newer revision is unviewed again', () => {
    canvas().setVisible(true);
    canvas().hydrate([diagramVisual({ revision: 2 })]);
    expect(stored()[S]).toEqual({ v_diagram: 2 });
    // A reload: the store is new, the browser's marks are not.
    useCanvasStore.setState({ sessions: {} });
    canvas().hydrate([diagramVisual({ revision: 2 })]);
    expect(unviewedCount(S)).toBe(0);
    useCanvasStore.setState({ sessions: {} });
    canvas().hydrate([diagramVisual({ revision: 3 })]);
    expect([...slice().unviewed]).toEqual(['v_diagram']);
    expect(missedVisuals([diagramVisual({ revision: 3 }), planVisual()]).map((m) => [m.id, m.what]))
      .toEqual([['v_diagram', 'updated'], ['v_plan', 'drew']]);
  });

  it("the owner's own revision is not news to them", () => {
    canvas().hydrate([diagramVisual()]);
    canvas().apply(changed(diagramVisual({ revision: 2, origin: 'owner' })));
    expect(unviewedCount(S)).toBe(0);
    expect(missedVisuals([diagramVisual({ revision: 2, origin: 'owner' })])).toEqual([]);
  });

  it('visual.removed drops the visual, its mark and anything queued, and reselects', () => {
    canvas().setVisible(true);
    canvas().hydrate([diagramVisual(), planVisual()]);
    canvas().select('v_plan');
    canvas().apply({ type: 'visual.removed', sessionId: S, visualId: 'v_plan' });
    expect(slice().order).toEqual(['v_diagram']);
    expect(slice().visuals.v_plan).toBeUndefined();
    expect(slice().confirmed.v_plan).toBeUndefined();
    expect(slice().selectedId).toBe('v_diagram');
    expect(stored()[S]).toEqual({ v_diagram: 1 });
    canvas().apply({ type: 'visual.removed', sessionId: 'another', visualId: 'v_diagram' });
    expect(slice().order).toEqual(['v_diagram']);
  });

  it('a hydrate after expectFresh drops what the server no longer lists, but keeps what arrived meanwhile', () => {
    canvas().hydrate([diagramVisual(), planVisual()]);
    canvas().expectFresh();
    canvas().apply(changed(optionsVisual()));
    canvas().hydrate([diagramVisual()]);
    expect(slice().order).toEqual(['v_diagram', 'v_options']);
    // Without a fresh fetch announced, a hydrate only adds.
    canvas().hydrate([]);
    expect(slice().order).toEqual(['v_diagram', 'v_options']);
  });

  it('prunes marks to the sessions that still exist', () => {
    markViewed('gone', 'v1', 3);
    markViewed(S, 'v2', 1);
    pruneViewed(new Set([S]));
    expect(stored()).toEqual({ [S]: { v2: 1 } });
    forgetSessions([S]);
    expect(stored()).toEqual({});
  });
});

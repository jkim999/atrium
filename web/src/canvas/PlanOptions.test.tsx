import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanSpec, Visual } from '@shared/schema';
import { setApiForTests } from '../api/client';
import { applyCanvasEvent, resetCanvasForTests } from '../state/canvas';
import { makeEntry } from '../test-fixtures';
import { ASK_PLACEHOLDER } from './AskPopover';
import { CanvasPanel } from './index';
import { addStep, canMove, moveStep, newStepId, renameStep, toggleSkip } from './plan-edits';
import { SESSION_ID, optionsSpec, optionsVisual, planSpec, planVisual } from './test-visuals';

vi.mock('../state/live', () => ({ onServerEvent: () => () => {} }));

const feedbackPath = `/sessions/${SESSION_ID}/canvas/feedback`;
const step = (id: string) => document.querySelector<HTMLElement>(`[data-step-id="${id}"]`)!;
const option = (id: string) => document.querySelector<HTMLElement>(`[data-option-id="${id}"]`)!;
const stepIds = (spec: PlanSpec) => spec.phases.map((ph) => ph.steps.map((s) => s.id));

function show(visual: Visual, live: 'atrium' | 'external' = 'atrium') {
  render(
    <CanvasPanel
      sessionId={SESSION_ID} entry={makeEntry({ id: SESSION_ID, live })}
      visuals={[visual]} unreadableVisuals={[]} onSend={vi.fn()} onFork={vi.fn()}
    />,
  );
  return userEvent.setup();
}

/** A server that accepts every PUT and feedback post. */
function acceptingApi() {
  let revision = 1;
  const put = vi.fn(async (_path: string, body?: unknown) => {
    revision += 1;
    return planVisual({ spec: (body as { spec: PlanSpec }).spec, revision, origin: 'owner' });
  });
  const post = vi.fn(async () => ({ uuid: 'u1' }));
  return { put, post, restore: setApiForTests({ put: put as never, post: post as never }) };
}

describe('PlanView', () => {
  let restore = () => {};
  beforeEach(() => resetCanvasForTests());
  afterEach(() => restore());

  it('draws phases as sections and steps with their status in words', () => {
    show(planVisual());
    expect(screen.getByRole('region', { name: 'Foundation' })).toHaveTextContent('1/2');
    expect(step('s1')).toHaveAttribute('data-status', 'done');
    expect(step('s2')).toHaveTextContent('In progress');
    expect(step('s3')).toHaveTextContent('To do');
  });

  it('skip toggles status and counts as one pending edit', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    await user.click(within(step('s3')).getByRole('button', { name: 'Skip this step' }));
    expect(step('s3')).toHaveAttribute('data-status', 'skipped');
    expect(api.put.mock.calls[0]![1]).toMatchObject({ baseRevision: 1 });
    expect(await screen.findByText('1 change not sent')).toBeInTheDocument();
    expect(screen.getByText('marked step "Draw the panel" as skipped')).toBeInTheDocument();

    await user.click(within(step('s3')).getByRole('button', { name: 'Restore this step' }));
    expect(step('s3')).toHaveAttribute('data-status', 'todo');
    await waitFor(() => expect(screen.queryByText(/not sent/)).toBeNull());
  });

  it('moves a step with the keyboard-operable buttons', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    expect(within(step('s1')).getByRole('button', { name: 'Move up' })).toBeDisabled();
    await user.click(within(step('s1')).getByRole('button', { name: 'Move down' }));
    const foundation = screen.getByRole('region', { name: 'Foundation' });
    expect([...foundation.querySelectorAll('[data-step-id]')].map((el) => el.getAttribute('data-step-id'))).toEqual(['s2', 's1']);
    expect(await screen.findByText('1 change not sent')).toBeInTheDocument();
  });

  it('expands a step to show its detail', async () => {
    const user = show(planVisual());
    const toggle = within(step('s2')).getByRole('button', { name: 'Build the store' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(screen.getByText('Atomic writes, one file per session.')).toBeVisible();
  });

  it('a comment on a step asks about that step', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    await user.click(within(step('s2')).getByRole('button', { name: 'Comment on this step' }));
    const dialog = await screen.findByRole('dialog', { name: 'About Build the store' });
    await user.type(within(dialog).getByPlaceholderText(ASK_PLACEHOLDER), 'use sqlite instead{Enter}');
    expect(api.post).toHaveBeenCalledWith(feedbackPath, {
      visualId: 'v_plan', action: { type: 'ask', target: { kind: 'step', id: 's2' }, text: 'use sqlite instead' },
    });
  });

  it('Approve posts approve_plan, with the note when one was written', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    await user.type(screen.getByRole('textbox', { name: 'Note for Claude (optional)' }), 'ship phase one first');
    await user.click(screen.getByRole('button', { name: 'Approve plan' }));
    expect(api.post).toHaveBeenLastCalledWith(feedbackPath, {
      visualId: 'v_plan', action: { type: 'approve_plan', note: 'ship phase one first' },
    });
    expect(screen.getByText('Sent to Claude')).toBeInTheDocument();
  });

  it('an approved plan says so instead of offering Approve again, until the plan changes', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    await user.click(screen.getByRole('button', { name: 'Approve plan' }));
    expect(api.post).toHaveBeenLastCalledWith(feedbackPath, { visualId: 'v_plan', action: { type: 'approve_plan' } });
    expect(await screen.findByText('Approved at revision 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve plan' })).toBeNull();

    // Claude revises it: the approval was for the plan as it stood.
    act(() => applyCanvasEvent({ type: 'visual.changed', sessionId: SESSION_ID, visual: planVisual({ revision: 2 }) }));
    expect(screen.queryByText(/Approved at revision/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeInTheDocument();
  });

  it('marks steps Claude added or changed in the latest revision', () => {
    const previous: PlanSpec = { phases: [{ ...planSpec.phases[0]!, steps: [{ id: 's1', title: 'Write the schema', status: 'todo' }] }] };
    show(planVisual({ previous, revision: 2 }));
    expect(step('s1')).toHaveAttribute('data-change', 'changed');
    expect(step('s3')).toHaveAttribute('data-change', 'added');
  });

  it('read-only shows the plan without actions', () => {
    show(planVisual(), 'external');
    expect(screen.queryByRole('button', { name: 'Approve plan' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip this step' })).toBeNull();
    expect(step('s1')).toBeInTheDocument();
  });

  it('plan edits are pure: skip restores the status Claude gave, moves cross phases', () => {
    const skipped = toggleSkip(planSpec, planSpec, 's2');
    expect(skipped.phases[0]!.steps[1]!.status).toBe('skipped');
    expect(toggleSkip(skipped, planSpec, 's2')).toEqual(planSpec);
    expect(planSpec.phases[0]!.steps[1]!.status).toBe('doing');

    expect(stepIds(moveStep(planSpec, 's2', 1))).toEqual([['s1'], ['s2', 's3']]);
    expect(stepIds(moveStep(planSpec, 's3', -1))).toEqual([['s1', 's2', 's3'], []]);
    expect(canMove(planSpec, 's1', -1)).toBe(false);
    expect(canMove(planSpec, 's3', 1)).toBe(false);
    expect(moveStep(planSpec, 's1', -1)).toBe(planSpec);
  });
});

describe('OptionsView', () => {
  let restore = () => {};
  beforeEach(() => resetCanvasForTests());
  afterEach(() => restore());

  it('shows the question, each option and the recommendation', () => {
    show(optionsVisual());
    expect(screen.getByRole('heading', { name: 'Where should the queue live?' })).toBeInTheDocument();
    expect(option('redis')).toHaveTextContent('Recommended');
    expect(option('redis')).toHaveTextContent('No new service');
    expect(option('pg')).not.toHaveTextContent('Recommended');
  });

  it('Choose posts the choice and marks it; Change choice reopens the options', async () => {
    const post = vi.fn(async () => ({ uuid: 'u1' }));
    restore = setApiForTests({ post: post as never });
    const user = show(optionsVisual());
    await user.click(screen.getByRole('button', { name: 'Choose Postgres' }));
    expect(post).toHaveBeenCalledWith(feedbackPath, { visualId: 'v_options', action: { type: 'choose', optionId: 'pg' } });
    await waitFor(() => expect(option('pg')).toHaveAttribute('data-state', 'chosen'));
    expect(option('pg')).toHaveTextContent('Chosen');
    expect(option('redis')).toHaveAttribute('data-state', 'dimmed');
    expect(screen.queryByRole('button', { name: /^Choose / })).toBeNull();
    expect(screen.queryByText(/not sent/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Change choice' }));
    expect(option('redis')).toHaveAttribute('data-state', 'open');
    await user.click(within(option('redis')).getByRole('button', { name: 'Add a note with this choice' }));
    await user.type(within(option('redis')).getByRole('textbox'), 'simpler{Enter}');
    expect(post).toHaveBeenLastCalledWith(feedbackPath, {
      visualId: 'v_options', action: { type: 'choose', optionId: 'redis', note: 'simpler' },
    });
    await waitFor(() => expect(option('redis')).toHaveAttribute('data-state', 'chosen'));
  });

  it("a recommendation is Claude's, so its Choose is not amber either", () => {
    show(optionsVisual());
    expect(screen.getByRole('button', { name: 'Choose Redis' })).toHaveAttribute('data-variant', 'outline');
    expect(screen.getByRole('button', { name: 'Choose Postgres' })).toHaveAttribute('data-variant', 'outline');
  });

  it('with no recommendation, no Choose is primary', () => {
    const plain = { ...optionsSpec, options: optionsSpec.options.map((o) => ({ ...o, recommended: false })) };
    show(optionsVisual({ spec: plain, agentSpec: plain }));
    for (const button of screen.getAllByRole('button', { name: /^Choose / })) expect(button).toHaveAttribute('data-variant', 'outline');
  });

  it('a visual that arrives already chosen shows the choice', () => {
    const chosen = { ...optionsSpec, chosen: 'redis' };
    show(optionsVisual({ spec: chosen, agentSpec: chosen }));
    expect(option('redis')).toHaveAttribute('data-state', 'chosen');
    expect(option('pg')).toHaveAttribute('data-state', 'dimmed');
  });

  it('asking about an option targets that option', async () => {
    const post = vi.fn(async () => ({ uuid: 'u1' }));
    restore = setApiForTests({ post: post as never });
    const user = show(optionsVisual());
    await user.click(screen.getByRole('button', { name: 'Ask about Redis' }));
    const dialog = await screen.findByRole('dialog', { name: 'About Redis' });
    await user.type(within(dialog).getByPlaceholderText(ASK_PLACEHOLDER), 'what about durability?{Enter}');
    expect(post).toHaveBeenCalledWith(feedbackPath, {
      visualId: 'v_options', action: { type: 'ask', target: { kind: 'option', id: 'redis' }, text: 'what about durability?' },
    });
  });

  it('read-only shows the options without Choose', () => {
    show(optionsVisual(), 'external');
    expect(screen.queryByRole('button', { name: /^Choose / })).toBeNull();
    expect(option('redis')).toBeInTheDocument();
  });
});

describe('PlanView: the owner\'s own steps and keyboard focus', () => {
  let restore = () => {};
  beforeEach(() => resetCanvasForTests());
  afterEach(() => restore());
  const bar = () => screen.getByRole('group', { name: 'Unsent changes' });
  const order = (phase: string) => [...screen.getByRole('region', { name: phase }).querySelectorAll<HTMLElement>('[data-step-id]')]
    .map((el) => el.dataset.stepId);

  it('after a move, focus stays on the same action of the moved step, across a phase too', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    const up = () => within(step('s3')).getByRole('button', { name: 'Move up' });
    up().focus();
    await user.keyboard('{Enter}');
    expect(order('Foundation')).toEqual(['s1', 's2', 's3']);
    expect(document.activeElement).toBe(up());
    await user.keyboard('{Enter}');
    expect(order('Foundation')).toEqual(['s1', 's3', 's2']);
    expect(document.activeElement).toBe(up());
    await user.keyboard('{Enter}');
    expect(order('Foundation')[0]).toBe('s3');
    // At the very top "Move up" is spent; focus goes to the way back down, not to the page.
    expect(document.activeElement).toBe(within(step('s3')).getByRole('button', { name: 'Move down' }));
  });

  it('Add step between two steps puts a named todo step there and counts one unsent change', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    await user.click(screen.getByRole('button', { name: 'Add a step after Write the schema' }));
    const field = screen.getByRole('textbox', { name: 'New step after Write the schema' });
    expect(document.activeElement).toBe(field);
    await user.type(field, 'Add a migration{Enter}');
    const steps = [...screen.getByRole('region', { name: 'Foundation' }).querySelectorAll<HTMLElement>('[data-step-id]')];
    expect(steps.map((el) => el.dataset.stepId?.replace(/^s_[0-9a-z]{4}$/, 'NEW'))).toEqual(['s1', 'NEW', 's2']);
    expect(steps[1]).toHaveAttribute('data-status', 'todo');
    expect(steps[1]).toHaveTextContent('Add a migration');
    expect(bar()).toHaveTextContent('1 change not sent');
    expect(bar()).toHaveTextContent('added step "Add a migration"');
    const sent = (api.put.mock.calls[0]![1] as { spec: PlanSpec }).spec;
    expect(sent.phases[0]!.steps[1]).toMatchObject({ title: 'Add a migration', status: 'todo' });
    expect(sent.phases[0]!.steps[1]!.id).toMatch(/^s_[0-9a-z]{4}$/);
  });

  it('Add step at the end of a phase appends; Escape or an empty name adds nothing', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    const add = () => screen.getByRole('button', { name: 'Add a step at the end of Foundation' });
    await user.click(add());
    await user.keyboard('half a name{Escape}');
    expect(api.put).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(add()));
    await user.click(add());
    await user.keyboard('   {Enter}');
    expect(api.put).not.toHaveBeenCalled();
    await user.click(add());
    await user.keyboard('Backfill{Enter}');
    expect(order('Foundation')).toHaveLength(3);
    expect(screen.getByRole('region', { name: 'Foundation' })).toHaveTextContent('Backfill');
  });

  it('renames a step in place on double-click and on F2, as one unsent change; Escape keeps the title', async () => {
    const api = acceptingApi();
    restore = api.restore;
    const user = show(planVisual());
    const name = within(step('s3')).getByText(planSpec.phases[1]!.steps[0]!.title);
    await user.dblClick(name);
    const field = () => screen.getByRole('textbox', { name: /^Rename step/ }) as HTMLInputElement;
    expect(field().value).toBe(planSpec.phases[1]!.steps[0]!.title);
    await user.clear(field());
    await user.type(field(), 'Ship behind a flag{Enter}');
    expect(step('s3')).toHaveTextContent('Ship behind a flag');
    expect(bar()).toHaveTextContent(/renamed step ".+" to "Ship behind a flag"/);

    within(step('s2')).getByRole('button', { name: 'Skip this step' }).focus();
    const before = step('s2').querySelector('.step__name')?.textContent;
    await user.keyboard('{F2}');
    await user.type(field(), ' and more{Escape}');
    expect(step('s2').querySelector('.step__name')?.textContent).toBe(before);
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('a read-only plan offers neither', async () => {
    const user = show(planVisual(), 'external');
    expect(screen.queryByRole('button', { name: /^Add a step/ })).toBeNull();
    await user.dblClick(step('s1').querySelector('.step__name')!);
    expect(screen.queryByRole('textbox', { name: /^Rename step/ })).toBeNull();
  });

  it('plan-edits: addStep, renameStep and a fresh id that the plan does not use', () => {
    const added = addStep(planSpec, 'p1', 1, { id: 's_new1', title: 'Between' });
    expect(stepIds(added)[0]).toEqual(['s1', 's_new1', 's2']);
    expect(added.phases[0]!.steps[1]).toEqual({ id: 's_new1', title: 'Between', status: 'todo' });
    expect(stepIds(planSpec)[0]).toEqual(['s1', 's2']);
    expect(renameStep(planSpec, 's2', 'Renamed').phases[0]!.steps[1]!.title).toBe('Renamed');
    const taken = { phases: [{ id: 'p', title: 'P', steps: [{ id: 's_0000', title: 'x', status: 'todo' as const }] }] };
    const rolls = [0, 0, 0.5];
    expect(newStepId(taken, () => rolls.shift() ?? 0.9)).toBe('s_i000');
    expect(newStepId(planSpec)).toMatch(/^s_[0-9a-z]{4}$/);
  });
});

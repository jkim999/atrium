import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BuildView, Review } from '@shared/schema';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setApiForTests } from '../api/client';
import { makeBrief } from '../session/fixtures';
import { SidePanel } from '../session/SidePanel';
import { usePanel } from '../session/panel-prefs';
import { useSessionKeys } from '../session/keys';
import { applyBuildEvent, resetBuildsForTests } from '../state/builds';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { resetSettingsForTests } from '../state/settings';
import { makeEntry } from '../test-fixtures';
import { BuildPanel } from './BuildPanel';
import { menuItems } from './BuildMenu';
import { TrackOffer } from './TrackOffer';
import { BUILD_ID, REVIEW_ID, makeBuildView, makeEntryBuild, makeFinding, makeReview, phases } from './fixtures';

const entry = makeEntry({ title: 'Limiter session', cwd: '/home/dev/harbor', build: makeEntryBuild() });
const other = makeEntry({ title: 'Docs session', cwd: '/home/dev/harbor' });
const api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() };
let restore: () => void;
let served: BuildView;

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

/** Serve `build` to the panel, with a change to review and both reviewers ready unless told otherwise. */
function serve(build: BuildView, o: { preview?: unknown; reviewers?: unknown } = {}): void {
  served = build;
  api.get.mockImplementation(async (path: string) => {
    if (path === '/reviewers') return o.reviewers ?? [{ id: 'codex', ok: true }, { id: 'claude', ok: true }];
    if (path.endsWith('/review-preview')) {
      if (o.preview instanceof Error) throw o.preview;
      return o.preview ?? { files: 14, insertions: 420, deletions: 88, bytes: 9000, baseRef: 'abc1234' };
    }
    return served;
  });
}

function mount(build: BuildView, o: Parameters<typeof serve>[1] = {}) {
  serve(build, o);
  return render(<MemoryRouter><BuildPanel entry={entry} /><Where /></MemoryRouter>);
}

const primaries = (container: HTMLElement) => [...container.querySelectorAll('.btn[data-variant="primary"]')].map((b) => b.textContent);
const reviewed = (over: Partial<Review> = {}, build: Partial<BuildView> = {}) =>
  makeBuildView(entry.id, { reviews: [makeReview(over)], phases: phases({ implement: 'done', review: 'active' }), active: 'review', ...build });

beforeEach(() => {
  resetBuildsForTests();
  resetSessionsForTests();
  resetSettingsForTests();
  localStorage.clear();
  for (const fn of Object.values(api)) fn.mockReset();
  restore = setApiForTests(api);
  useSessions.getState().apply({ type: 'sessions.changed', entries: [entry, other], removed: [] });
});
afterEach(() => restore());

describe('the Build tab', () => {
  it('shows the track, what the build is made of, and its sessions', async () => {
    mount(makeBuildView(entry.id));
    expect(await screen.findByRole('heading', { name: 'Rate limits' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Implement, in progress' })).toBeInTheDocument();
    expect(screen.getByText('docs/specs/limits-design.md')).toBeInTheDocument();
    expect(screen.getByText('No plan found')).toBeInTheDocument();
    expect(screen.getByText('abc1234')).toBeInTheDocument();
    expect(screen.getByText('Limiter session')).toBeInTheDocument();
    expect(screen.getByText('this session')).toBeInTheDocument();
  });

  it('goes to the turn where a phase began', async () => {
    mount(makeBuildView(entry.id));
    await userEvent.click(await screen.findByRole('button', { name: 'Spec, done' }));
    expect(screen.getByTestId('where').textContent).toBe(`/s/${entry.id}?station=u2`);
    expect(screen.getByRole('button', { name: 'Review, not started' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('sets a missing plan path, and shows why a change was refused', async () => {
    const user = userEvent.setup();
    mount(makeBuildView(entry.id));
    await user.click(await screen.findByRole('button', { name: 'Set the plan' }));
    api.patch.mockResolvedValueOnce(makeBuildView(entry.id, { planPath: 'docs/plans/limits.md' }));
    await user.keyboard('docs/plans/limits.md{Enter}');
    expect(api.patch).toHaveBeenCalledWith(`/builds/${BUILD_ID}`, { planPath: 'docs/plans/limits.md' });
    expect(await screen.findByText('docs/plans/limits.md')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change the base commit' }));
    api.patch.mockRejectedValueOnce(new ApiError({ code: 'bad_ref', message: '"nope" is not a commit in this repository.', status: 400 }));
    await user.keyboard('{Control>}a{/Control}nope{Enter}');
    expect(await screen.findByText('"nope" is not a commit in this repository.')).toBeInTheDocument();
  });

  it('adds a session from the same directory', async () => {
    const user = userEvent.setup();
    mount(makeBuildView(entry.id));
    await user.click(await screen.findByRole('button', { name: 'Add a session' }));
    api.post.mockResolvedValueOnce(makeBuildView(entry.id, { sessionIds: [entry.id, other.id] }));
    await user.click(screen.getByRole('button', { name: 'Docs session' }));
    expect(api.post).toHaveBeenCalledWith(`/builds/${BUILD_ID}/sessions`, { sessionId: other.id, member: true });
    expect(await screen.findByRole('link', { name: 'Docs session' })).toHaveAttribute('href', `/s/${other.id}`);
  });

  it('offers the overrides that fit the state, and asks twice before it stops tracking', () => {
    const labels = (build: BuildView, confirming = false) =>
      menuItems(build, { onRename: () => undefined, confirming, confirm: () => undefined }).map((i) => i.label);
    expect(labels(makeBuildView(entry.id))).toEqual(['Mark Implement done', 'Skip Review', 'Rename', 'Close build', 'Stop tracking…']);
    const overridden = makeBuildView(entry.id, { phaseOverrides: { plan: 'skipped' }, closedAt: 5, active: null, phases: phases({ implement: 'done', review: 'skipped' }) });
    expect(labels(overridden, true)).toEqual(['Clear overrides', 'Rename', 'Reopen build', 'Stop tracking and delete its reviews']);
  });
});

describe('the Review section', () => {
  it('teaches the surface and says what a review sends, with one primary action', async () => {
    const view = mount(makeBuildView(entry.id));
    expect(await screen.findByText(/A second model reads the diff against the spec and plan/)).toBeInTheDocument();
    expect(await screen.findByText('Sends 14 files (+420 −88), the spec and the plan to OpenAI on your account.')).toBeInTheDocument();
    expect(primaries(view.container)).toEqual(['Review with Codex']);
  });

  it('starts a review with the other vendor\'s model and the focus typed', async () => {
    const user = userEvent.setup();
    mount(makeBuildView(entry.id, { implementer: 'codex' }));
    expect(await screen.findByText(/to Anthropic on your account/)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: /look at in particular/ }), 'the limiter');
    api.post.mockResolvedValueOnce(makeReview({ status: 'running', reviewer: 'claude', findings: [] }));
    await user.click(screen.getByRole('button', { name: 'Review with Claude' }));
    expect(api.post).toHaveBeenCalledWith(`/builds/${BUILD_ID}/reviews`, { reviewer: 'claude', focus: 'the limiter' });
    expect(await screen.findByText('starting')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Review with/ })).toBeNull();
  });

  it('dims the action and says why when the reviewer cannot be used or nothing changed', async () => {
    const user = userEvent.setup();
    const off = mount(makeBuildView(entry.id), { reviewers: [{ id: 'codex', ok: false, reason: 'Codex is not signed in. Run `npx codex login`.' }, { id: 'claude', ok: true }] });
    const button = await screen.findByRole('button', { name: 'Review with Codex' });
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByText('npx codex login')).toBeInTheDocument();
    await user.click(button);
    expect(api.post).not.toHaveBeenCalled();
    expect(primaries(off.container)).toEqual([]);
    off.unmount();
    mount(makeBuildView(entry.id), { preview: new ApiError({ code: 'no_changes', message: 'Nothing has changed since `abc1234`.', status: 400 }) });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Review with Codex' })).toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByText(/Nothing has changed since/)).toBeInTheDocument();
  });

  it('shows a running review as who, what and how long, and cancels it', async () => {
    const user = userEvent.setup();
    const running = makeReview({ status: 'running', findings: [], startedAt: Date.now() - 65_000, endedAt: undefined });
    mount(makeBuildView(entry.id, { reviews: [running] }));
    expect(await screen.findByText('starting')).toBeInTheDocument();
    applyBuildEvent({ type: 'review.activity', buildId: BUILD_ID, reviewId: running.id, text: 'reading src/limiter.ts', elapsedMs: 65_000 });
    expect(await screen.findByText('reading src/limiter.ts')).toBeInTheDocument();
    expect(screen.getByText(/^1:0\d$/)).toBeInTheDocument();
    api.post.mockResolvedValueOnce({ ...running, status: 'cancelled' });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.post).toHaveBeenCalledWith(`/builds/${BUILD_ID}/reviews/${running.id}/cancel`, {});
  });

  it('says why the last review stopped and offers another', async () => {
    mount(makeBuildView(entry.id, { reviews: [makeReview({ status: 'failed', error: 'The review took longer than 15 minutes.', findings: [] })] }));
    expect(await screen.findByText('The review took longer than 15 minutes.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review again with Codex' })).toBeInTheDocument();
  });

  it('lists findings by weight, heavy ones checked, with sending as the one primary action', async () => {
    const view = mount(reviewed());
    expect(await screen.findByText('Changes requested')).toBeInTheDocument();
    expect(screen.getByText('One path is wrong.')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Blockers 1', 'Major 1', 'Minor 1']);
    expect(screen.getByText('src/limiter.ts:12')).toBeInTheDocument();
    const checks = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checks.map((c) => c.checked)).toEqual([true, true, false]);
    expect(screen.getByRole('button', { name: 'Limit checked too late' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'No test for anonymous callers' })).toHaveAttribute('aria-expanded', 'false');
    expect(primaries(view.container)).toEqual(['Send 2 to session']);
    await userEvent.click(checks[0] as HTMLInputElement);
    await userEvent.click(checks[1] as HTMLInputElement);
    expect(primaries(view.container)).toEqual([]);
    expect(screen.getByRole('button', { name: 'Send 0 to session' })).toBeDisabled();
  });

  it('sends the checked findings to the implementing session and leaves a record', async () => {
    const user = userEvent.setup();
    mount(reviewed());
    await screen.findByText('Changes requested');
    const after = makeReview();
    const sent = { ...after, findings: after.findings.map((f, i) => (i < 2 ? { ...f, state: 'sent' as const, sentTo: entry.id, sentAt: Date.now() } : f)) };
    api.post.mockResolvedValueOnce(sent);
    await user.click(screen.getByRole('button', { name: 'Send 2 to session' }));
    expect(api.post).toHaveBeenCalledWith(`/builds/${BUILD_ID}/reviews/${REVIEW_ID}/send`, { findingIds: ['f1', 'f2'], sessionId: entry.id });
    const record = await screen.findByText(/2 sent to/);
    expect(within(record).getByRole('link', { name: 'Limiter session' })).toHaveAttribute('href', `/s/${entry.id}`);
    expect(screen.queryByText('Limit checked too late')).toBeNull();
    expect(screen.getByText('Window length written twice')).toBeInTheDocument();
  });

  it('dismisses without asking, and restores from the record', async () => {
    const user = userEvent.setup();
    mount(reviewed({ findings: [makeFinding('f1', { severity: 'blocker', title: 'Only one' })] }));
    await screen.findByText('Changes requested');
    api.patch.mockResolvedValueOnce(makeReview({ findings: [makeFinding('f1', { severity: 'blocker', title: 'Only one', state: 'dismissed' })] }));
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(api.patch).toHaveBeenCalledWith(`/builds/${BUILD_ID}/reviews/${REVIEW_ID}/findings/f1`, { state: 'dismissed' });
    expect(await screen.findByText(/1 dismissed/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show' }));
    api.patch.mockResolvedValueOnce(makeReview({ findings: [makeFinding('f1', { severity: 'blocker', title: 'Only one' })] }));
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(api.patch).toHaveBeenLastCalledWith(`/builds/${BUILD_ID}/reviews/${REVIEW_ID}/findings/f1`, { state: 'open' });
    expect(await screen.findByRole('checkbox')).toBeInTheDocument();
  });

  it('makes reviewing again the primary action once the code has moved on', async () => {
    const view = mount(reviewed({ outdated: true }));
    expect(await screen.findByText('The code changed after this review.')).toBeInTheDocument();
    await waitFor(() => expect(primaries(view.container)).toEqual(['Review again with Codex']));
    expect(screen.getByRole('button', { name: 'Send 2 to session' })).toBeInTheDocument();
  });

  it('has no primary action when nothing is left to do', async () => {
    const view = mount(reviewed({ verdict: 'approve', findings: [] }, { phases: phases({ implement: 'done', review: 'done' }), active: null }));
    expect(await screen.findByText('Approved')).toBeInTheDocument();
    await screen.findByText(/Sends 14 files/);
    expect(primaries(view.container)).toEqual([]);
  });

  it('chooses which member the findings go to', async () => {
    const user = userEvent.setup();
    mount(reviewed({}, { sessionIds: [entry.id, other.id] }));
    await screen.findByText('Changes requested');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Session the findings go to' }), other.id);
    api.post.mockResolvedValueOnce(makeReview());
    await user.click(screen.getByRole('button', { name: 'Send 2 to session' }));
    expect(api.post).toHaveBeenCalledWith(expect.stringContaining('/send'), { findingIds: ['f1', 'f2'], sessionId: other.id });
  });

  it('shows what a reviewer wrote as text, never as markup', async () => {
    const hostile = '<img src=x onerror="alert(1)"> **bold** [link](javascript:alert(1))';
    const view = mount(reviewed({ summary: hostile, findings: [makeFinding('f1', { severity: 'blocker', title: hostile, detail: hostile, suggestion: hostile })] }));
    await screen.findByText('Changes requested');
    expect(view.container.querySelector('img, strong, a[href^="javascript"]')).toBeNull();
    expect(screen.getAllByText(hostile, { exact: false }).length).toBeGreaterThanOrEqual(3);
  });

  it('summarises earlier rounds in a line each, and announces a review that finishes in view', async () => {
    const first = makeReview({ id: 'c0000002-0000-4000-8000-000000000002', startedAt: 10, endedAt: 20 });
    const running = makeReview({ id: 'c0000003-0000-4000-8000-000000000003', status: 'running', round: 2, startedAt: 30, endedAt: undefined, findings: [] });
    const build = makeBuildView(entry.id, { reviews: [first, running] });
    mount(build);
    await screen.findByText('starting');
    expect(document.querySelector('.review [role="status"]')?.textContent).toBe('');
    const second = { ...running, status: 'done' as const, verdict: 'approve' as const, endedAt: 40, findings: [makeFinding('f1', { state: 'fixed' })] };
    served = { ...build, reviews: [first, second] };
    applyBuildEvent({ type: 'build.changed', build: served });
    expect(await screen.findByText('Round 1 · Codex · 3 findings')).toBeInTheDocument();
    expect(document.querySelector('.review [role="status"]')?.textContent).toBe('Review finished: 0 findings.');
    expect(screen.getByText('1 from the last round fixed')).toBeInTheDocument();
  });
});

describe('ways into a build', () => {
  it('offers to track a session that wrote a spec, once, until dismissed', async () => {
    const user = userEvent.setup();
    const plain = makeEntry({ title: 'No build yet' });
    const wrote = makeBrief({ files: [{ path: '/repo/docs/specs/x-design.md', edits: 1, lastStation: 0 }] });
    const onTracked = vi.fn();
    const quiet = render(<TrackOffer entry={plain} brief={makeBrief()} onTracked={onTracked} />);
    expect(quiet.container.querySelector('[data-build-offer]')).toBeNull();
    quiet.unmount();
    const inBuild = render(<TrackOffer entry={entry} brief={wrote} onTracked={onTracked} />);
    expect(inBuild.container.querySelector('[data-build-offer]')).toBeNull();
    inBuild.unmount();

    const offered = render(<TrackOffer entry={plain} brief={wrote} onTracked={onTracked} />);
    api.post.mockResolvedValueOnce(makeBuildView(plain.id));
    await user.click(screen.getByRole('button', { name: 'Track as a build' }));
    expect(api.post).toHaveBeenCalledWith('/builds', { sessionId: plain.id });
    await waitFor(() => expect(onTracked).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(offered.container.querySelector('[data-build-offer]')).toBeNull();
    offered.unmount();
    const again = render(<TrackOffer entry={plain} brief={wrote} onTracked={onTracked} />);
    expect(again.container.querySelector('[data-build-offer]')).toBeNull();
  });

  function Panel({ withBuild }: { withBuild: boolean }) {
    const panel = usePanel('brief');
    useSessionKeys({
      onHome: () => undefined, onNextNeeding: () => undefined, onStep: () => undefined, onTab: panel.setTab,
      onBuild: () => { if (withBuild) panel.setTab('build'); },
      onTogglePanel: () => undefined, onRename: () => undefined, onAnswer: () => undefined, onReply: () => undefined,
    });
    return <SidePanel panel={panel} unviewed={0} brief={<p>brief body</p>} canvas={<p>canvas body</p>} build={withBuild ? <p>build body</p> : undefined} openFindings={3} />;
  }

  it('has a Build tab only for a session in a build, badged with what waits, reached with g b', async () => {
    const user = userEvent.setup();
    const without = render(<Panel withBuild={false} />);
    expect(screen.queryByRole('tab', { name: /Build/ })).toBeNull();
    await user.keyboard('gb');
    expect(screen.getByText('brief body')).toBeVisible();
    without.unmount();

    const view = render(<Panel withBuild />);
    expect(screen.getByRole('tab', { name: /Build/ }).textContent).toContain('3');
    await user.keyboard('gb');
    expect(screen.getByRole('tab', { name: /Build/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('build body')).toBeVisible();
    await user.keyboard('b');
    expect(screen.getByRole('tab', { name: 'Brief' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('gb');
    view.rerender(<Panel withBuild={false} />);
    expect(screen.getByRole('tab', { name: 'Brief' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('brief body')).toBeVisible();
  });
});

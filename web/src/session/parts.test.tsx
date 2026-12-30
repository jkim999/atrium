import type { TimelineItem } from '@shared/schema';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BriefPanel } from './BriefPanel';
import { Conversation } from './Conversation';
import { PlanCard } from './PlanCard';
import { QuestionCard } from './QuestionCard';
import { makeBrief, makeDetail, makeRequest, makeStation, textItem, toolItem, userItem } from './fixtures';
import { ago } from './format';
import { groupItems } from './groups';
import { CanvasChip } from './items/CanvasChip';
import { ToolItem } from './items/ToolItem';
import { parseCanvasMessage } from './items/canvas-message';

type Tool = Extract<TimelineItem, { type: 'tool' }>;

/** A `Stamp` label by its full text (its parts sit in separate nodes). */
const stamp = (text: string) =>
  screen.getByText((_, el) => el?.classList.contains('ses-stamp') === true && el.textContent === text);

describe('ToolItem', () => {
  it('is one line until opened, then shows input, result and the truncated note', async () => {
    const user = userEvent.setup();
    const item = toolItem('t1', 'st-0', { result: 'line 1\nline 2', resultTruncated: true }) as Tool;
    render(<ToolItem item={item} />);
    expect(screen.queryByText(/line 1/)).toBeNull();
    await user.click(screen.getByRole('button', { name: /Bash/ }));
    expect(screen.getByText(/"command": "npm test"/)).toBeTruthy();
    expect(screen.getByText(/line 1/)).toBeTruthy();
    expect(screen.getByText(/truncated/i)).toBeTruthy();
  });

  it('names a failed call in words, not only colour', () => {
    render(<ToolItem item={toolItem('t1', 'st-0', { status: 'error' }) as Tool} />);
    expect(screen.getByText('failed')).toBeTruthy();
  });
});

describe('CanvasChip', () => {
  const ask = '[canvas] On the diagram "Auth flow" (id v_3k2, revision 4) the user selected the node "Token service" and says: why is this separate?';

  it('shows the visual title and the ask sentence, not the raw message', () => {
    render(<CanvasChip text={ask} />);
    expect(screen.getByText('why is this separate?')).toBeTruthy();
    expect(stamp('Asked · Auth flow · Token service')).toBeTruthy();
    expect(screen.queryByText(/revision 4/)).toBeNull();
  });

  it('reads edits and choices, and falls back to the plain text', () => {
    const edits = '[canvas] The user edited the diagram "Auth flow" (id v_3k2). Their edits are now the current version; read_canvas returns it. Changes: renamed node "DB" to "Postgres"; added node "Rate limiter". Treat these as the user\'s intended design.';
    expect(parseCanvasMessage(edits)).toMatchObject({
      verb: 'Edited', title: 'Auth flow', sentence: 'renamed node "DB" to "Postgres"; added node "Rate limiter"', label: 'Sent edits to Auth flow',
    });
    expect(parseCanvasMessage('[canvas] For "Where should the queue live?" (id v_1) the user chose "Redis streams". Note: keep it simple'))
      .toMatchObject({ verb: 'Chose', title: 'Where should the queue live?', sentence: 'Redis streams. keep it simple', label: 'Chose Redis streams' });
    expect(parseCanvasMessage('[canvas] The user approved the plan "Build plan" (id v_2, revision 3).'))
      .toMatchObject({ verb: 'Approved', title: 'Build plan', label: 'Approved the plan' });
    expect(parseCanvasMessage(ask)).toMatchObject({ label: 'Asked about Token service' });
    expect(parseCanvasMessage('[canvas] On the plan "Build plan" (id v_2, revision 3) the user says: too many phases'))
      .toMatchObject({ target: null, sentence: 'too many phases', label: 'Asked about Build plan' });
    expect(parseCanvasMessage('[canvas] something new')).toMatchObject({ title: null, sentence: 'something new', label: 'Canvas action' });
  });
});

describe('Conversation', () => {
  const brief = makeBrief({ stations: [makeStation(0, { label: 'Set up the queue' })] });

  it('while the turn runs, collapses a long run of tool calls to a count with the last one visible', async () => {
    const user = userEvent.setup();
    const tools = Array.from({ length: 8 }, (_, i) => toolItem(`t${i}`, 'st-0', { summary: `step ${i}` }));
    render(<Conversation items={[userItem('st-0', 'Go'), ...tools]} brief={brief} active hasMore={false} loadingOlder={false} onLoadOlder={() => {}} />);
    expect(screen.queryByText('step 0')).toBeNull();
    expect(screen.getByText('step 7')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '8 tool calls' }));
    expect(screen.getByText('step 0')).toBeTruthy();
  });

  it('once the turn is over, folds three calls or more to one line that names them', async () => {
    const user = userEvent.setup();
    const tools = ['Read', 'Edit', 'Bash'].map((name, i) => toolItem(`t${i}`, 'st-0', { name, summary: `step ${i}` }));
    render(<Conversation items={[userItem('st-0', 'Go'), ...tools]} brief={brief} hasMore={false} loadingOlder={false} onLoadOlder={() => {}} />);
    expect(screen.queryByText(/^step/)).toBeNull();
    expect(screen.getByText('Read, Edit, Bash')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '3 tool calls' }));
    expect(screen.getAllByText(/^step/)).toHaveLength(3);
  });

  it('keeps a short run open and thinking closed', async () => {
    const user = userEvent.setup();
    const items: TimelineItem[] = [
      userItem('st-0', 'Go'),
      { type: 'thinking', id: 'h1', stationUuid: 'st-0', at: 1, text: 'private reasoning' },
      toolItem('t0', 'st-0', { summary: 'only step' }),
      textItem('a1', 'st-0', 'Finished.'),
    ];
    render(<Conversation items={items} brief={brief} hasMore loadingOlder={false} onLoadOlder={() => {}} />);
    expect(screen.getByText('only step')).toBeTruthy();
    expect(screen.queryByText('private reasoning')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Thought for a moment' }));
    expect(screen.getByText('private reasoning')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Load earlier' })).toBeTruthy();
  });

  it('heads each station with its turn number and says when there is nothing yet', () => {
    const { rerender } = render(<Conversation items={[userItem('st-0', 'Go')]} brief={brief} hasMore={false} loadingOlder={false} onLoadOlder={() => {}} />);
    expect(screen.getByRole('region', { name: 'Turn 1' })).toBeTruthy();
    expect(screen.getByText('Set up the queue')).toBeTruthy();
    rerender(<Conversation items={[]} brief={makeBrief({ stations: [] })} hasMore={false} loadingOlder={false} onLoadOlder={() => {}} />);
    expect(screen.getByText(/No turns yet/)).toBeTruthy();
  });

  it('groups by station and folds consecutive tools into one run', () => {
    const groups = groupItems([
      userItem('st-0', 'Go'), toolItem('t0', 'st-0'), toolItem('t1', 'st-0'), textItem('a', 'st-0', 'x'),
      toolItem('t2', 'st-0'), userItem('st-1', 'Next'),
    ]);
    expect(groups.map((g) => g.stationUuid)).toEqual(['st-0', 'st-1']);
    expect(groups[0]?.blocks.map((b) => (b.kind === 'tools' ? b.items.length : b.kind))).toEqual(['prompt', 2, 'item', 1]);
  });
});

describe('QuestionCard', () => {
  it('posts answers keyed by question text, joining multi-select labels with a comma', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn(async () => {});
    const request = makeRequest('s', {
      kind: 'question', toolName: 'AskUserQuestion', allowAlways: false,
      questions: [
        { question: 'Which store?', header: 'Store', multiSelect: false, options: [{ label: 'Postgres', description: 'Relational' }, { label: 'SQLite' }] },
        { question: 'Which checks?', multiSelect: true, options: [{ label: 'Lint' }, { label: 'Types' }, { label: 'Tests' }] },
        { question: 'Name?', multiSelect: false, options: [{ label: 'atrium' }] },
      ],
    });
    render(<QuestionCard request={request} onDecide={onDecide} />);
    const submit = screen.getByRole('button', { name: 'Submit answers' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('radio', { name: /Postgres/ }));
    await user.click(screen.getByRole('checkbox', { name: 'Lint' }));
    await user.click(screen.getByRole('checkbox', { name: 'Tests' }));
    const name = screen.getByRole('group', { name: 'Name?' });
    await user.click(within(name).getByRole('radio', { name: 'Other' }));
    await user.type(within(name).getByRole('textbox', { name: 'Other answer' }), 'concourse');
    await user.click(submit);
    expect(onDecide).toHaveBeenCalledWith({
      decision: 'allow',
      answers: { 'Which store?': 'Postgres', 'Which checks?': 'Lint, Tests', 'Name?': 'concourse' },
    });
  });
});

describe('PlanCard', () => {
  it('renders the plan as markdown; Approve allows and Keep planning denies with the note', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn(async () => {});
    const request = makeRequest('s', { kind: 'plan', toolName: 'ExitPlanMode', input: { plan: '## Steps\n\n1. Add the queue' } });
    render(<PlanCard request={request} onDecide={onDecide} />);
    expect(screen.getByRole('heading', { name: 'Steps' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onDecide).toHaveBeenCalledWith({ decision: 'allow' });
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Say what should change' }));
    await user.type(screen.getByRole('textbox', { name: 'What should change' }), 'split step 1');
    await user.click(screen.getByRole('button', { name: 'Keep planning' }));
    expect(onDecide).toHaveBeenLastCalledWith({ decision: 'deny', note: 'split step 1' });
  });
});

describe('BriefPanel', () => {
  const NOW = 10 * 3_600_000;
  const summary = {
    headline: 'Uploads now resume after a dropped connection', standing: 'All tests pass.', next: 'Review the retry cap.',
    decisions: ['Chunks are 5 MB'], openQuestions: ['Keep the old endpoint?'], stationLabels: {},
    generatedAt: NOW - 5 * 60_000, coversThroughUuid: 'st-2', model: 'haiku',
  };
  const base = { deltaSnapshot: null, summaryState: 'idle' as const, onSummary: () => {}, now: NOW };

  it('labels the summary with its model and age, and lists decisions and open questions', async () => {
    const user = userEvent.setup();
    const onSummary = vi.fn();
    const detail = makeDetail({ brief: { summary } });
    render(<BriefPanel {...base} entry={detail.entry} brief={detail.brief} onSummary={onSummary} />);
    expect(stamp('Summary · haiku · 5m ago')).toBeTruthy();
    expect(screen.getByRole('heading', { name: summary.headline })).toBeTruthy();
    expect(screen.getByText('Chunks are 5 MB')).toBeTruthy();
    expect(screen.getByText('Keep the old endpoint?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Refresh summary' }));
    expect(onSummary).toHaveBeenCalled();
  });

  it('shows a skeleton while the summary is pending and a quiet line when it failed', () => {
    const detail = makeDetail();
    const { rerender } = render(<BriefPanel {...base} entry={detail.entry} brief={detail.brief} summaryState="pending" />);
    expect(screen.getByLabelText('Writing a summary')).toBeTruthy();
    rerender(<BriefPanel {...base} entry={detail.entry} brief={detail.brief} summaryState="failed" />);
    expect(screen.getByText(/The summary could not be written/)).toBeTruthy();
  });

  it('falls back to the Claude Code recap, labelled with its age', () => {
    const detail = makeDetail({ brief: { recap: { text: 'Fixed the flaky upload test.', at: NOW - 2 * 3_600_000 } } });
    render(<BriefPanel {...base} entry={detail.entry} brief={detail.brief} />);
    expect(stamp('Claude Code recap · 2h ago')).toBeTruthy();
    expect(screen.getByText('Fixed the flaky upload test.')).toBeTruthy();
  });

  it('counts turns, files and errors since you left, and Catch me up asks for a summary', async () => {
    const user = userEvent.setup();
    const onSummary = vi.fn();
    const detail = makeDetail({
      brief: { stations: [makeStation(0), makeStation(1, { seen: false, outcome: 'error', label: 'Run the migration' })] },
    });
    const delta = { fromStation: 1, stations: 1, files: ['/work/example/db/migrate.ts', '/work/example/db/schema.sql'], errors: 2 };
    render(<BriefPanel {...base} entry={detail.entry} brief={detail.brief} deltaSnapshot={delta} onSummary={onSummary} />);
    const since = screen.getByRole('region', { name: '1 turn since you left' });
    expect(within(since).getByText('Run the migration')).toBeTruthy();
    expect(within(since).getByText('2 files changed')).toBeTruthy();
    expect(within(since).getByText('2 errors')).toBeTruthy();
    await user.click(within(since).getByRole('button', { name: 'Catch me up' }));
    expect(onSummary).toHaveBeenCalled();
  });

  it('groups files by directory with edit counts, lists tasks, and reports unreadable lines', () => {
    const detail = makeDetail({
      brief: {
        files: [
          { path: '/work/example/src/queue.ts', edits: 3, lastStation: 1 },
          { path: '/work/example/src/retry.ts', edits: 1, lastStation: 2 },
          { path: '/work/example/README.md', edits: 1, lastStation: 2 },
        ],
        tasks: [{ text: 'Write the queue', status: 'completed' }, { text: 'Wire retries', status: 'in_progress' }],
        unreadableLines: 4,
      },
    });
    render(<BriefPanel {...base} entry={detail.entry} brief={detail.brief} />);
    const src = screen.getByRole('group', { name: 'src/' });
    expect(within(src).getByText('queue.ts')).toBeTruthy();
    expect(within(src).getByText('3 edits')).toBeTruthy();
    expect(screen.getByText('Wire retries').closest('li')?.textContent).toMatch(/in progress/);
    expect(screen.getByText('4 lines unreadable')).toBeTruthy();
    expect(screen.getByText('Make uploads resumable')).toBeTruthy();
  });

  it('shows what the session waits on first, above everything else', () => {
    const detail = makeDetail();
    render(<BriefPanel {...base} entry={detail.entry} brief={detail.brief} waiting={<p>Waiting in the terminal: Bash</p>} />);
    const panel = document.querySelector('.ses-brief') as HTMLElement;
    expect(panel.firstElementChild?.textContent).toBe('Waiting in the terminal: Bash');
  });
});

describe('ago', () => {
  it('reads as a short relative age', () => {
    expect(ago(1_000_000, 1_000_000 + 20_000)).toBe('just now');
    expect(ago(0, 59 * 60_000)).toBe('59m ago');
    expect(ago(0, 3 * 3_600_000)).toBe('3h ago');
    expect(ago(0, 49 * 3_600_000)).toBe('2d ago');
  });
});

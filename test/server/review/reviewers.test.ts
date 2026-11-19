import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Diff } from '../../../server/build/git';
import { CLAUDE_REVIEW_TOOLS, ClaudeReviewer, reviewOptions, reviewToolAllowed, type QueryFn } from '../../../server/review/claude-reviewer';
import { CODEX_THREAD_OPTIONS, CodexReviewer, NOT_SIGNED_IN, commandActivity } from '../../../server/review/codex-reviewer';
import { FakeReviewer } from '../../../server/review/fake-reviewer';
import { ReviewParseError, type ReviewInput } from '../../../server/review/prompt';
import { ReviewAborted, type ReviewRun } from '../../../server/review/reviewer';
import { reviewersFor } from '../../../server/review/reviewers';
import { finding } from '../build/fixtures';

const diff: Diff = { text: '+x', stat: '1 file changed', files: ['src/a.ts', 'src/b.ts'], hash: 'h', bytes: 2, insertions: 1, deletions: 0 };
const input: ReviewInput = { cwd: '/repo', baseRef: 'abc', diff, specText: null, planText: null, focus: '', prior: [] };
const run = (over: Partial<ReviewRun> = {}): ReviewRun => ({ input, signal: new AbortController().signal, onActivity: () => undefined, ...over });

describe('reviewersFor', () => {
  it('gives scripted reviewers with the fake driver and the real ones otherwise', () => {
    const fake = reviewersFor({ driver: 'fake' });
    expect(fake.codex).toBeInstanceOf(FakeReviewer);
    expect(fake.claude).toBeInstanceOf(FakeReviewer);
    const real = reviewersFor({ driver: 'sdk' });
    expect(real.codex).toBeInstanceOf(CodexReviewer);
    expect(real.claude).toBeInstanceOf(ClaudeReviewer);
  });
});

describe('FakeReviewer', () => {
  it('finds four things the first time and approves once they were looked at', async () => {
    const activity = vi.fn();
    const first = await new FakeReviewer('codex').review(run({ onActivity: activity }));
    expect(first.reply.findings.map((f) => f.severity)).toEqual(['blocker', 'major', 'minor', 'minor']);
    expect(first.reply.findings[0]?.file).toBe('src/a.ts');
    expect(activity).toHaveBeenCalledTimes(2);
    const second = await new FakeReviewer('codex').review(run({ input: { ...input, prior: [finding('p1')] } }));
    expect(second.reply).toMatchObject({ verdict: 'approve', findings: [], fixed: ['p1'] });
  });

  it('stops when cancelled, and fails on a reply it cannot read', async () => {
    const stop = new AbortController();
    const pending = new FakeReviewer('codex', { delayMs: 5000 }).review(run({ signal: stop.signal }));
    stop.abort();
    await expect(pending).rejects.toBeInstanceOf(ReviewAborted);
    await expect(new FakeReviewer('codex', { script: () => 'not json' }).review(run())).rejects.toBeInstanceOf(ReviewParseError);
  });
});

describe('CodexReviewer', () => {
  it('reads only: no writes, no approvals, no network, no web search', () => {
    expect(CODEX_THREAD_OPTIONS).toEqual({
      sandboxMode: 'read-only', approvalPolicy: 'never', networkAccessEnabled: false, webSearchMode: 'disabled',
    });
  });

  it('is available once Codex is signed in', async () => {
    const home = mkdtempSync(join(tmpdir(), 'atrium-codex-'));
    const reviewer = new CodexReviewer({ CODEX_HOME: home });
    expect(await reviewer.available()).toEqual({ ok: false, reason: NOT_SIGNED_IN });
    writeFileSync(join(home, 'auth.json'), '{}');
    expect(await reviewer.available()).toEqual({ ok: true });
    rmSync(home, { recursive: true });
    expect(await new CodexReviewer({ CODEX_HOME: home, CODEX_API_KEY: 'set' }).available()).toEqual({ ok: true });
  });

  it('refuses to run under a test runner', async () => {
    await expect(new CodexReviewer({ VITEST: 'true' }).review(run())).rejects.toThrow(/refusing to run a Codex review/);
  });

  it('shows a command without its shell wrapper', () => {
    expect(commandActivity("/bin/zsh -lc 'git diff --'")).toBe('git diff --');
    expect(commandActivity('rg --files')).toBe('rg --files');
    expect(commandActivity(`bash -lc "cat ${'a'.repeat(200)}"`)).toHaveLength(80);
  });
});

describe('ClaudeReviewer', () => {
  const reply = JSON.stringify({ verdict: 'approve', summary: 'Fine.', findings: [], fixed: [] });
  const scripted = (messages: unknown[]): QueryFn =>
    ((() => (async function* () { yield* messages; })()) as unknown) as QueryFn;

  it('may read, search and list, and nothing else', async () => {
    const options = reviewOptions(run(), new AbortController());
    expect(options.tools).toEqual([...CLAUDE_REVIEW_TOOLS]);
    expect(options).toMatchObject({ cwd: '/repo', model: 'opus', settingSources: [], persistSession: false });
    const ask = (tool: string) => options.canUseTool?.(tool, { file_path: '/repo/a.ts' }, { signal: new AbortController().signal } as never);
    expect(await ask('Read')).toMatchObject({ behavior: 'allow' });
    for (const tool of ['Bash', 'Edit', 'Write', 'WebFetch', 'mcp__x__y']) expect(await ask(tool)).toMatchObject({ behavior: 'deny' });
  });

  it('reads inside the repository only, whichever way a path tries to leave it', async () => {
    const ok = (tool: string, input: unknown) => reviewToolAllowed('/repo', tool, input);
    expect(ok('Read', { file_path: '/repo/src/a.ts' })).toBe(true);
    expect(ok('Read', { file_path: 'src/a.ts' })).toBe(true);
    expect(ok('Grep', { pattern: 'limit' })).toBe(true);
    expect(ok('Glob', { pattern: '**/*.ts', path: '/repo/src' })).toBe(true);
    for (const file_path of ['/Users/x/.ssh/id_rsa', '../secrets.env', '/repo/../etc/passwd', '/repository/a.ts']) {
      expect(ok('Read', { file_path })).toBe(false);
    }
    expect(ok('Read', {})).toBe(false);
    expect(ok('Grep', { pattern: 'key', path: '/Users/x' })).toBe(false);
    expect(ok('Glob', { pattern: '/etc/*' })).toBe(false);
    expect(ok('Glob', { pattern: '../../*' })).toBe(false);
    expect(ok('Grep', { pattern: 'key', glob: '../*.pem' })).toBe(false);
    expect(ok('Bash', { command: 'ls' })).toBe(false);

    // Reading tools are approved without the permission callback, so the hook is what stops them.
    const hook = reviewOptions(run(), new AbortController()).hooks?.PreToolUse?.[0]?.hooks[0];
    const ask = (tool_name: string, tool_input: unknown) =>
      hook?.({ hook_event_name: 'PreToolUse', tool_name, tool_input } as never, undefined, { signal: new AbortController().signal });
    expect(await ask('Read', { file_path: '/repo/a.ts' })).toEqual({});
    expect(await ask('Read', { file_path: '/Users/x/.ssh/id_rsa' })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
    expect(await ask('Bash', { command: 'cat /etc/passwd' })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
  });

  it('reports what it reads and returns the review with the model that ran', async () => {
    const activity = vi.fn();
    const messages = [
      { type: 'system', subtype: 'init', model: 'claude-opus-5-5' },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/repo/src/a.ts' } }, { type: 'text', text: 'hm' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: reply },
    ];
    const out = await new ClaudeReviewer(scripted(messages)).review(run({ onActivity: activity }));
    expect(out).toMatchObject({ model: 'claude-opus-5-5', reply: { verdict: 'approve' } });
    expect(activity).toHaveBeenCalledWith('reading src/a.ts');
  });

  it('fails on an unreadable answer, an error result, and no result', async () => {
    const result = (over: object) => [{ type: 'result', subtype: 'success', is_error: false, result: reply, ...over }];
    await expect(new ClaudeReviewer(scripted(result({ result: 'no' }))).review(run())).rejects.toBeInstanceOf(ReviewParseError);
    await expect(new ClaudeReviewer(scripted(result({ subtype: 'error_max_turns' }))).review(run())).rejects.toThrow(/did not finish/);
    await expect(new ClaudeReviewer(scripted([])).review(run())).rejects.toThrow(/without an answer/);
  });

  it('refuses the real SDK under a test runner', async () => {
    await expect(new ClaudeReviewer().review(run())).rejects.toThrow(/refusing to run a Claude review/);
  });
});

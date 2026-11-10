import { describe, expect, it } from 'vitest';
import type { PermissionRequest } from '../../../shared/schema';
import { PermissionBroker, pendingOf } from '../../../server/run/permissions';
import type { DriverPermissionAsk } from '../../../server/run/driver';

const SID = '11111111-1111-4111-8111-111111111111';
const QUESTION = {
  questions: [{
    question: 'Which database should it use?', header: 'Database', multiSelect: false,
    options: [{ label: 'SQLite', description: 'One file' }, { label: 'Postgres', description: 'A server' }],
  }],
};

function ask(over: Partial<DriverPermissionAsk> = {}): DriverPermissionAsk {
  return { id: 'req-1', toolName: 'Bash', input: { command: 'npm test' }, allowAlways: true, signal: new AbortController().signal, ...over };
}

function track(broker: PermissionBroker): { requested: PermissionRequest[]; resolved: unknown[] } {
  const requested: PermissionRequest[] = [];
  const resolved: unknown[] = [];
  broker.on('requested', (r: PermissionRequest) => requested.push(r));
  broker.on('resolved', (r: unknown) => resolved.push(r));
  return { requested, resolved };
}

describe('PermissionBroker', () => {
  it('builds a tool request with inputSummary and resolves allow / always', async () => {
    const b = new PermissionBroker();
    const t = track(b);
    const reply = b.ask(SID, ask({ title: 'Run tests', description: 'Runs npm test' }));
    expect(t.requested[0]).toMatchObject({
      id: 'req-1', sessionId: SID, toolName: 'Bash', kind: 'tool', inputSummary: 'npm test', allowAlways: true,
      title: 'Run tests', description: 'Runs npm test',
    });
    expect(b.pendingFor(SID).map((r) => r.id)).toEqual(['req-1']);
    expect(b.resolve('req-1', { decision: 'always' })).toBe(true);
    expect(await reply).toEqual({ behavior: 'allow', always: true });
    expect(t.resolved).toEqual([{ sessionId: SID, requestId: 'req-1', outcome: 'allowed' }]);
    expect(b.pendingFor(SID)).toEqual([]);
    expect(b.resolve('req-1', { decision: 'allow' })).toBe(false);
  });

  it('always is downgraded to once when always-allow is not offered', async () => {
    const b = new PermissionBroker();
    const reply = b.ask(SID, ask({ allowAlways: false }));
    b.resolve('req-1', { decision: 'always' });
    expect(await reply).toEqual({ behavior: 'allow', always: false });
  });

  it('deny carries the note', async () => {
    const b = new PermissionBroker();
    const t = track(b);
    const reply = b.ask(SID, ask());
    b.resolve('req-1', { decision: 'deny', note: 'use pnpm instead' });
    const r = await reply;
    expect(r.behavior).toBe('deny');
    expect(r.behavior === 'deny' && r.message).toContain('use pnpm instead');
    expect(t.resolved).toEqual([{ sessionId: SID, requestId: 'req-1', outcome: 'denied' }]);
  });

  it('a question request carries its questions and allow returns answers in updatedInput', async () => {
    const b = new PermissionBroker();
    const t = track(b);
    const reply = b.ask(SID, ask({ toolName: 'AskUserQuestion', input: QUESTION }));
    expect(t.requested[0]).toMatchObject({ kind: 'question', questions: [{ question: 'Which database should it use?', multiSelect: false, options: [{ label: 'SQLite' }, { label: 'Postgres' }] }] });
    b.resolve('req-1', { decision: 'allow', answers: { 'Which database should it use?': 'SQLite' } });
    expect(await reply).toEqual({
      behavior: 'allow', always: false,
      updatedInput: { ...QUESTION, answers: { 'Which database should it use?': 'SQLite' } },
    });
  });

  it('ExitPlanMode is kind plan', () => {
    const b = new PermissionBroker();
    const t = track(b);
    void b.ask(SID, ask({ toolName: 'ExitPlanMode', input: { plan: 'x' } }));
    expect(t.requested[0]?.kind).toBe('plan');
  });

  it('an aborted signal settles as deny and resolves cancelled', async () => {
    const b = new PermissionBroker();
    const t = track(b);
    const ctrl = new AbortController();
    const reply = b.ask(SID, ask({ signal: ctrl.signal }));
    ctrl.abort();
    expect((await reply).behavior).toBe('deny');
    expect(t.resolved).toEqual([{ sessionId: SID, requestId: 'req-1', outcome: 'cancelled' }]);
    expect(b.resolve('req-1', { decision: 'allow' })).toBe(false);
  });

  it('an already-aborted signal denies at once without a request', async () => {
    const b = new PermissionBroker();
    const t = track(b);
    const ctrl = new AbortController();
    ctrl.abort();
    expect((await b.ask(SID, ask({ signal: ctrl.signal }))).behavior).toBe('deny');
    expect(t.requested).toEqual([]);
  });

  it('cancelAll settles every request of one session only', async () => {
    const b = new PermissionBroker();
    const other = '33333333-3333-4333-8333-333333333333';
    const r1 = b.ask(SID, ask({ id: 'a' }));
    const r2 = b.ask(other, ask({ id: 'b' }));
    b.cancelAll(SID, 'Atrium is shutting down.');
    expect(await r1).toEqual({ behavior: 'deny', message: 'Atrium is shutting down.' });
    expect(b.pendingFor(other).map((r) => r.id)).toEqual(['b']);
    b.resolve('b', { decision: 'allow' });
    expect((await r2).behavior).toBe('allow');
  });

  it('pendingOf: question text, Bash command, other tool name, capped at 140', () => {
    const b = new PermissionBroker();
    expect(pendingOf([])).toBeNull();
    void b.ask(SID, ask({ id: 'q', toolName: 'AskUserQuestion', input: QUESTION }));
    expect(pendingOf(b.pendingFor(SID))).toEqual({ kind: 'question', text: 'Which database should it use?' });
    b.cancelAll(SID, 'x');
    void b.ask(SID, ask({ id: 'c' }));
    expect(pendingOf(b.pendingFor(SID))).toEqual({ kind: 'permission', text: 'Wants to run `npm test`' });
    b.cancelAll(SID, 'x');
    void b.ask(SID, ask({ id: 'w', toolName: 'WebFetch', input: { url: 'https://example.com' } }));
    expect(pendingOf(b.pendingFor(SID))).toEqual({ kind: 'permission', text: 'Wants to use WebFetch' });
    b.cancelAll(SID, 'x');
    void b.ask(SID, ask({ id: 'l', input: { command: `echo ${'word '.repeat(40)}` } }));
    expect(pendingOf(b.pendingFor(SID))?.text.length).toBeLessThanOrEqual(140);
  });
});

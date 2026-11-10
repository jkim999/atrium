import { describe, expect, it } from 'vitest';
import {
  StderrRing, crashMessage, isCanvasServer, toCallToolResult, toPermissionResult, userMessage, wrapHandler,
} from '../../../server/run/sdk-map';

const UUID = '44444444-4444-4444-8444-444444444444';

describe('sdk-map', () => {
  it('userMessage stamps uuid and origin human, string content, no parent tool', () => {
    expect(userMessage({ uuid: UUID, text: 'hello' })).toEqual({
      type: 'user', uuid: UUID, parent_tool_use_id: null, origin: { kind: 'human' },
      message: { role: 'user', content: 'hello' },
    });
  });

  it('toPermissionResult: allow passes input (or updatedInput) and maps always to the suggestions', () => {
    const input = { command: 'npm test' };
    const suggestions = [{ type: 'addRules' as const, rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow' as const, destination: 'session' as const }];
    expect(toPermissionResult({ behavior: 'allow', always: false }, input, suggestions)).toEqual({ behavior: 'allow', updatedInput: input });
    expect(toPermissionResult({ behavior: 'allow', always: true }, input, suggestions)).toEqual({ behavior: 'allow', updatedInput: input, updatedPermissions: suggestions });
    expect(toPermissionResult({ behavior: 'allow', always: true }, input, undefined)).toEqual({ behavior: 'allow', updatedInput: input });
    expect(toPermissionResult({ behavior: 'deny', message: 'no' }, input, suggestions)).toEqual({ behavior: 'deny', message: 'no' });
  });

  it('toPermissionResult: AskUserQuestion answers ride in updatedInput', () => {
    const input = { questions: [{ question: 'Which?', header: 'H', multiSelect: true, options: [] }] };
    const updated = { ...input, answers: { 'Which?': 'A, B' } };
    expect(toPermissionResult({ behavior: 'allow', always: false, updatedInput: updated }, input, undefined))
      .toEqual({ behavior: 'allow', updatedInput: updated });
  });

  it('isCanvasServer trusts source sdk with name atrium only', () => {
    expect(isCanvasServer({ name: 'atrium', source: 'sdk' })).toBe(true);
    expect(isCanvasServer({ name: 'atrium', source: 'project' })).toBe(false);
    expect(isCanvasServer({ name: 'other', source: 'sdk' })).toBe(false);
    expect(isCanvasServer(undefined)).toBe(false);
  });

  it('toCallToolResult / wrapHandler turn a canvas handler result into an MCP result', async () => {
    expect(toCallToolResult({ text: 'ok' })).toEqual({ content: [{ type: 'text', text: 'ok' }] });
    expect(toCallToolResult({ text: 'bad', isError: true })).toEqual({ content: [{ type: 'text', text: 'bad' }], isError: true });
    const wrapped = wrapHandler(async () => {
      throw new Error('kaput');
    });
    expect(await wrapped({})).toEqual({ content: [{ type: 'text', text: 'The tool failed: kaput' }], isError: true });
    expect(await wrapHandler(async (a) => ({ text: JSON.stringify(a) }))({ x: 1 })).toEqual({ content: [{ type: 'text', text: '{"x":1}' }] });
  });

  it('StderrRing keeps the last 4 KB and reports the last non-empty line', () => {
    const ring = new StderrRing(4096);
    ring.push('a'.repeat(5000));
    ring.push('\nfirst line\nlast line\n\n');
    expect(ring.text().length).toBeLessThanOrEqual(4096);
    expect(ring.lastLine()).toBe('last line');
    expect(new StderrRing().lastLine()).toBeNull();
  });

  it('crashMessage is short and never a stack trace', () => {
    expect(crashMessage(null)).toBe('Claude Code stopped unexpectedly.');
    expect(crashMessage('Error: auth failed')).toBe('Claude Code stopped unexpectedly: Error: auth failed');
    expect(crashMessage('x'.repeat(1000)).length).toBeLessThanOrEqual(240);
  });
});

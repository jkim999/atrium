import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { agentEdits, editsInLine } from '../../../server/brief/agent-edits';

const ID = '12345678-1234-4234-8234-123456789012';
const root = mkdtempSync(join(tmpdir(), 'atrium-agent-edits-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const use = (name: string, input: Record<string, unknown>): string =>
  JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 't', name, input }] } });

function project(name: string): { transcript: string; agents: string } {
  const dir = join(root, name);
  const agents = join(dir, ID, 'subagents');
  mkdirSync(agents, { recursive: true });
  return { transcript: join(dir, `${ID}.jsonl`), agents };
}

describe('editsInLine', () => {
  it('reads edit and write paths, and nothing from other lines', () => {
    expect(editsInLine(use('Edit', { file_path: '/a.ts' }))).toEqual(['/a.ts']);
    expect(editsInLine(use('NotebookEdit', { notebook_path: '/n.ipynb' }))).toEqual(['/n.ipynb']);
    expect(editsInLine(use('Bash', { command: 'echo \'"name":"Edit"\'' }))).toEqual([]);
    expect(editsInLine(use('Read', { file_path: '/a.ts' }))).toEqual([]);
    expect(editsInLine('{"name":"Edit" not json')).toEqual([]);
  });
});

describe('agentEdits', () => {
  it('is empty for a session without subagents', async () => {
    expect((await agentEdits(join(root, 'none', `${ID}.jsonl`), ID)).size).toBe(0);
  });

  it('groups edits by the Agent call that started the subagent, and rescans a file that grew', async () => {
    const p = project('one');
    writeFileSync(join(p.agents, 'agent-a1.jsonl'), `${use('Write', { file_path: '/x.ts' })}\n${use('Bash', { command: 'ls' })}\n`);
    writeFileSync(join(p.agents, 'agent-a1.meta.json'), JSON.stringify({ toolUseId: 'toolu_1' }));
    writeFileSync(join(p.agents, 'agent-b2.jsonl'), `${use('Edit', { file_path: '/y.ts' })}\n`);
    writeFileSync(join(p.agents, 'agent-b2.meta.json'), 'not json');
    expect([...(await agentEdits(p.transcript, ID))]).toEqual([['toolu_1', ['/x.ts']]]);
    appendFileSync(join(p.agents, 'agent-a1.jsonl'), `${use('Edit', { file_path: '/z.ts' })}\n`);
    expect((await agentEdits(p.transcript, ID)).get('toolu_1')).toEqual(['/x.ts', '/z.ts']);
  });
});

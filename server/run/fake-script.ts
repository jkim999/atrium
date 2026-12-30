/**
 * What the fake CLI does with a prompt, chosen by keyword (case-insensitive, whole word).
 * A `[canvas]` prompt is checked first; then permission, question, diagram, plan, options,
 * slow, fail, crash; anything else streams "Done: <prompt>".
 */
import type { DiagramSpec, OptionsSpec, PlanSpec } from '../../shared/schema';
import { canvasToolName, type CanvasToolResult } from './driver';
import type { Entry } from './fake-entries';
import { FakeCrash, type FakeTurn } from './fake-turn';

export const CANVAS_PREFIX = '[canvas]';
export const CANVAS_NOTE_MAX = 80;
export const PERMISSION_INPUT = { command: 'npm test', description: 'Run the test suite' };
export const PERMISSION_RESULT = 'Tests passed: 12 of 12';
export const QUESTION_TEXT = 'Which database should it use?';
export const QUESTION_INPUT = {
  questions: [{
    question: QUESTION_TEXT, header: 'Database', multiSelect: false,
    options: [
      { label: 'SQLite', description: 'A single file, no server to run' },
      { label: 'Postgres', description: 'A full database server' },
    ],
  }],
};
export const CANVAS_UNAVAILABLE = 'canvas tools not available';
export const FAIL_CODE = 'simulated failure';
const SLOW_CHUNKS = 30;
const SLOW_THINKING = 10;

export const SAMPLE_DIAGRAM: DiagramSpec = {
  direction: 'LR',
  groups: [{ id: 'edge', label: 'Edge' }, { id: 'core', label: 'Core' }, { id: 'data', label: 'Data' }],
  nodes: [
    { id: 'client', label: 'Client', kind: 'client', group: 'edge' },
    { id: 'gateway', label: 'Gateway', kind: 'service', group: 'edge', detail: 'Checks every request' },
    { id: 'tokens', label: 'Token service', kind: 'service', group: 'core' },
    { id: 'db', label: 'DB', kind: 'store', group: 'data' },
    { id: 'cache', label: 'Cache', kind: 'store', group: 'data' },
  ],
  edges: [
    { id: 'client->gateway', from: 'client', to: 'gateway', label: 'HTTPS', kind: 'call' },
    { id: 'gateway->tokens', from: 'gateway', to: 'tokens', label: 'verify token', kind: 'call' },
    { id: 'gateway->db', from: 'gateway', to: 'db', label: 'read and write', kind: 'data' },
    { id: 'tokens->cache', from: 'tokens', to: 'cache', label: 'cached keys', kind: 'data' },
    { id: 'tokens->db', from: 'tokens', to: 'db', label: 'load keys', kind: 'data' },
  ],
};

export const SAMPLE_PLAN: PlanSpec = {
  phases: [
    { id: 'prepare', title: 'Prepare', steps: [
      { id: 'read', title: 'Read the auth module', status: 'done' },
      { id: 'sites', title: 'List the call sites', status: 'doing' },
    ] },
    { id: 'change', title: 'Change', steps: [
      { id: 'cache', title: 'Add the token cache', detail: 'Keyed by token id', status: 'todo' },
      { id: 'tests', title: 'Update the tests', status: 'todo' },
    ] },
  ],
};

export const SAMPLE_OPTIONS: OptionsSpec = {
  question: 'Which cache should the token service use?',
  options: [
    { id: 'memory', title: 'In-process LRU', summary: 'A bounded map inside the service.', pros: ['No new moving parts'], cons: ['Lost on restart'], recommended: true },
    { id: 'redis', title: 'Redis', summary: 'A shared cache server.', pros: ['Shared across instances'], cons: ['One more service to run'] },
    { id: 'none', title: 'No cache', summary: 'Keep reading keys from the DB.', pros: ['Nothing to build'], cons: ['Slower token checks'] },
  ],
};

type CanvasScript = { tool: string; input: Entry; done: string };
// Inputs have the draw tools' own shape (spec §6.6): the title beside the spec's fields.
const CANVAS_SCRIPTS: Record<'diagram' | 'plan' | 'options', CanvasScript> = {
  diagram: { tool: 'draw_diagram', input: { title: 'Auth service', ...SAMPLE_DIAGRAM }, done: 'I drew the auth service on the canvas.' },
  plan: { tool: 'draw_plan', input: { title: 'Token cache plan', ...SAMPLE_PLAN }, done: 'The plan is on the canvas.' },
  options: { tool: 'draw_options', input: { title: 'Cache choice', ...SAMPLE_OPTIONS }, done: 'The options are on the canvas.' },
};

const has = (prompt: string, word: string): boolean => new RegExp(`\\b${word}\\b`, 'i').test(prompt);

async function permissionScript(t: FakeTurn): Promise<void> {
  const id = await t.callTool('Bash', PERMISSION_INPUT);
  const reply = await t.askPermission('Bash', PERMISSION_INPUT, { title: 'Claude wants to run npm test' });
  if (reply.behavior === 'allow') {
    t.finishTool(id, PERMISSION_RESULT, false);
    return t.say('The tests pass.');
  }
  t.finishTool(id, reply.message, true);
  return t.say(`Not running it. ${reply.message}`);
}

async function questionScript(t: FakeTurn): Promise<void> {
  const id = await t.callTool('AskUserQuestion', QUESTION_INPUT);
  const reply = await t.askPermission('AskUserQuestion', QUESTION_INPUT);
  if (reply.behavior === 'deny') {
    t.finishTool(id, reply.message, true);
    return t.say('No answer, so I will wait.');
  }
  const answers = (reply.updatedInput?.answers ?? {}) as Record<string, string>;
  const answer = answers[QUESTION_TEXT] ?? 'no answer';
  const content = `User has answered your questions: "${QUESTION_TEXT}"="${answer}". You can now continue with the user's answers in mind.`;
  t.finishTool(id, content, false, reply.updatedInput);
  return t.say(`Going with ${answer}.`);
}

async function callCanvas(t: FakeTurn, s: CanvasScript): Promise<CanvasToolResult> {
  const def = t.tools.find((d) => d.name === s.tool);
  if (def === undefined) return { text: CANVAS_UNAVAILABLE, isError: true };
  try {
    return await def.handler(s.input);
  } catch (err) {
    return { text: `The tool failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
  }
}

async function canvasScript(t: FakeTurn, s: CanvasScript): Promise<void> {
  const id = await t.callTool(canvasToolName(s.tool), s.input);
  const r = await callCanvas(t, s);
  t.finishTool(id, r.text, r.isError === true);
  return t.say(r.isError === true ? `Could not draw it: ${r.text}` : s.done);
}

async function slowScript(t: FakeTurn): Promise<void> {
  const gap = t.slowMs / (SLOW_CHUNKS + SLOW_THINKING);
  await t.think(SLOW_THINKING, gap);
  const chunks = Array.from({ length: SLOW_CHUNKS }, (_, i) => (i === 0 ? 'Working through it' : ' .'));
  return t.stream(chunks, gap);
}

export async function runScript(t: FakeTurn): Promise<void> {
  const p = t.prompt;
  const trimmed = p.trimStart();
  if (trimmed.startsWith(CANVAS_PREFIX)) return t.say(`Noted: ${trimmed.slice(CANVAS_PREFIX.length).trim().slice(0, CANVAS_NOTE_MAX)}`);
  if (has(p, 'permission')) return permissionScript(t);
  if (has(p, 'question')) return questionScript(t);
  for (const key of ['diagram', 'plan', 'options'] as const) {
    if (has(p, key)) return canvasScript(t, CANVAS_SCRIPTS[key]);
  }
  if (has(p, 'slow')) return slowScript(t);
  if (has(p, 'fail')) {
    t.apiError(FAIL_CODE);
    return t.fail(`API Error: ${FAIL_CODE}`);
  }
  if (has(p, 'crash')) throw new FakeCrash();
  return t.say(`Done: ${p}`);
}

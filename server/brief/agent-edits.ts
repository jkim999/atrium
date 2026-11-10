/**
 * Files edited by a session's subagents. Claude Code writes each subagent's transcript to
 * `<project>/<sessionId>/subagents/agent-<id>.jsonl`, with `agent-<id>.meta.json` naming the
 * `toolUseId` of the Agent call that started it. A session that delegates its work edits almost
 * nothing itself, so without these the Brief's file list is close to empty.
 */
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

/** Agent tool_use id → paths its subagent edited (one per edit call, in order). */
export type AgentEdits = ReadonlyMap<string, readonly string[]>;

const EDIT_NAME_RE = /"name":"(?:Edit|Write|MultiEdit|NotebookEdit)"/;
const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const NONE: AgentEdits = new Map();

type Cached = { size: number; mtimeMs: number; toolUseId: string | null; paths: string[] };
const cache = new Map<string, Cached>();

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Edited paths in one transcript line; only lines that name an edit tool are parsed. */
export function editsInLine(line: string): string[] {
  if (!EDIT_NAME_RE.test(line)) return [];
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return [];
  }
  if (!isObj(value) || value.type !== 'assistant' || !isObj(value.message)) return [];
  const content = value.message.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap((b: unknown) => {
    if (!isObj(b) || b.type !== 'tool_use' || typeof b.name !== 'string' || !EDIT_TOOLS.has(b.name) || !isObj(b.input)) return [];
    const path = b.input.file_path ?? b.input.notebook_path;
    return typeof path === 'string' && path !== '' ? [path] : [];
  });
}

async function toolUseIdOf(metaPath: string): Promise<string | null> {
  try {
    const meta: unknown = JSON.parse(await readFile(metaPath, 'utf8'));
    return isObj(meta) && typeof meta.toolUseId === 'string' ? meta.toolUseId : null;
  } catch {
    return null;
  }
}

async function scan(path: string): Promise<string[]> {
  const paths: string[] = [];
  const lines = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  for await (const line of lines) paths.push(...editsInLine(line));
  return paths;
}

async function readAgent(path: string): Promise<Cached | null> {
  try {
    const st = await stat(path);
    const hit = cache.get(path);
    if (hit !== undefined && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit;
    const fresh: Cached = {
      size: st.size,
      mtimeMs: st.mtimeMs,
      toolUseId: await toolUseIdOf(path.replace(/\.jsonl$/, '.meta.json')),
      paths: await scan(path),
    };
    cache.set(path, fresh);
    return fresh;
  } catch {
    return null;
  }
}

/**
 * Edits made by the subagents of the session whose transcript is at `transcriptPath`. Each
 * subagent file is scanned once and again only when it grows; a session without subagents costs
 * one failed `readdir`. Never throws.
 */
export async function agentEdits(transcriptPath: string, sessionId: string): Promise<AgentEdits> {
  const dir = join(dirname(transcriptPath), sessionId, 'subagents');
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.startsWith('agent-') && n.endsWith('.jsonl')).sort();
  } catch {
    return NONE;
  }
  const out = new Map<string, string[]>();
  for (const name of names) {
    const agent = await readAgent(join(dir, name));
    if (agent === null || agent.toolUseId === null || agent.paths.length === 0) continue;
    out.set(agent.toolUseId, [...(out.get(agent.toolUseId) ?? []), ...agent.paths]);
  }
  return out;
}

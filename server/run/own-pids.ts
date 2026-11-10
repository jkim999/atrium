/**
 * Pids of this server's descendant processes (the Claude Code children the SDK spawns),
 * so their own registry entries are not mistaken for "also open in a terminal" (spec §14).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** Descendants of `root` in a `pid ppid` table. Pure. */
export function descendantsOf(table: Array<[number, number]>, root: number): Set<number> {
  const found = new Set<number>();
  let frontier = [root];
  while (frontier.length > 0) {
    const parents = new Set(frontier);
    frontier = table.filter(([pid, ppid]) => parents.has(ppid) && !found.has(pid)).map(([pid]) => pid);
    frontier.forEach((pid) => found.add(pid));
  }
  return found;
}

export function parsePsTable(text: string): Array<[number, number]> {
  return text.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    return m === null ? [] : [[Number(m[1]), Number(m[2])] as [number, number]];
  });
}

export async function descendantPids(root: number = process.pid): Promise<Set<number>> {
  try {
    const { stdout } = await exec('ps', ['-A', '-o', 'pid=,ppid='], { env: { ...process.env, LC_ALL: 'C' } });
    return descendantsOf(parsePsTable(stdout), root);
  } catch (err) {
    console.warn('[atrium] could not list child processes:', err);
    return new Set();
  }
}

import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Config } from '../config';
import { registryDir } from './paths';

export type LiveProc = {
  pid: number;
  sessionId: string;
  cwd: string;
  busy: boolean;
  status: string;
  name?: string;
  entrypoint?: string;
};

const RegistryFileSchema = z.looseObject({
  pid: z.number().int().positive(),
  sessionId: z.string().min(1),
  cwd: z.string().default(''),
  status: z.string().default(''),
  procStart: z.string().optional(),
  name: z.string().optional(),
  entrypoint: z.string().optional(),
});

type RegistryFile = z.infer<typeof RegistryFileSchema>;

const START_TOLERANCE_MS = 2000;
const exec = promisify(execFile);

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Process start time in ms via `ps`, or null when `ps` is unavailable or says nothing. */
async function startTimeOf(pid: number): Promise<number | null> {
  try {
    const { stdout } = await exec('ps', ['-o', 'lstart=', '-p', String(pid)], { timeout: 3000 });
    const ms = Date.parse(stdout.trim());
    return Number.isNaN(ms) ? null : ms;
  } catch {
    return null;
  }
}

async function startMatches(file: RegistryFile): Promise<boolean> {
  if (file.procStart === undefined) return true;
  const claimed = Date.parse(file.procStart);
  if (Number.isNaN(claimed)) return true;
  const actual = await startTimeOf(file.pid);
  if (actual === null) return true;
  return Math.abs(actual - claimed) <= START_TOLERANCE_MS;
}

async function readOne(path: string): Promise<LiveProc | null> {
  let file: RegistryFile;
  try {
    file = RegistryFileSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch {
    return null;
  }
  if (!isAlive(file.pid) || !(await startMatches(file))) return null;
  return {
    pid: file.pid,
    sessionId: file.sessionId,
    cwd: file.cwd,
    busy: file.status === 'busy',
    status: file.status,
    ...(file.name !== undefined && { name: file.name }),
    ...(file.entrypoint !== undefined && { entrypoint: file.entrypoint }),
  };
}

/** Live Claude Code processes from `<claudeHome>/sessions/*.json`; a hint, never required. */
export async function readRegistry(c: Pick<Config, 'claudeHome'>): Promise<LiveProc[]> {
  const dir = registryDir(c);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const procs = await Promise.all(
    names.filter((n) => n.endsWith('.json')).map((n) => readOne(join(dir, n))),
  );
  return procs.filter((p): p is LiveProc => p !== null);
}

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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LSTART_RE = /^\s*[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})\s*$/;

/** Parse `ps -o lstart` style text ("Tue Nov 10 05:20:10 2026") as UTC ms; null if unparseable. */
function parseLstartUtc(text: string): number | null {
  const m = LSTART_RE.exec(text);
  if (m === null) return null;
  const month = MONTHS.indexOf(m[1] as string);
  if (month === -1) return null;
  const [day, hh, mm, ss, year] = [m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number];
  return Date.UTC(year, month, day, hh, mm, ss);
}

/**
 * Do the registry's `procStart` and `ps`'s lstart (both read as UTC) name the same
 * start time, within 2 s? null = cannot check (unparseable input).
 */
export function sameStart(procStart: string, psLstart: string): boolean | null {
  const a = parseLstartUtc(procStart);
  const b = parseLstartUtc(psLstart);
  if (a === null || b === null) return null;
  return Math.abs(a - b) <= START_TOLERANCE_MS;
}

/** Raw `ps` lstart text (printed in UTC), or null when `ps` is unavailable or says nothing. */
async function psLstart(pid: number): Promise<string | null> {
  try {
    const { stdout } = await exec('ps', ['-o', 'lstart=', '-p', String(pid)], {
      timeout: 3000,
      env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' },
    });
    return stdout.trim() === '' ? null : stdout.trim();
  } catch {
    return null;
  }
}

async function startMatches(file: RegistryFile): Promise<boolean> {
  if (file.procStart === undefined) return true;
  const actual = await psLstart(file.pid);
  if (actual === null) return true;
  return sameStart(file.procStart, actual) ?? true;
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

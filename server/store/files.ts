import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ZodType } from 'zod';

/**
 * Read and validate a JSON file. A missing file yields the fallback quietly; an
 * unreadable or invalid one is renamed to `<name>.corrupt-<ts>`, logged, and the
 * fallback is returned.
 */
export async function readJson<T>(path: string, schema: ZodType<T>, fallback: T): Promise<T> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
  try {
    return schema.parse(JSON.parse(text));
  } catch (err) {
    const moved = `${path}.corrupt-${Date.now()}`;
    console.warn(`[atrium] ${path} is invalid (${(err as Error).message.slice(0, 120)}); moved to ${moved}`);
    try {
      await rename(path, moved);
    } catch (renameErr) {
      console.warn(`[atrium] could not move ${path}: ${(renameErr as Error).message}`);
    }
    return fallback;
  }
}

const queues = new Map<string, Promise<void>>();
let tempCounter = 0;

async function writeOnce(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  tempCounter += 1;
  const temp = `${path}.${process.pid}.${tempCounter}.tmp`;
  await writeFile(temp, text, { mode: 0o600 });
  await rename(temp, path);
}

/** Atomic write (temp file in the same directory, then rename), serialised per path. */
export function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value, null, 2);
  const run = (queues.get(path) ?? Promise.resolve()).then(() => writeOnce(path, text));
  const tail = run.catch(() => undefined);
  queues.set(path, tail);
  void tail.then(() => {
    if (queues.get(path) === tail) queues.delete(path);
  });
  return run;
}

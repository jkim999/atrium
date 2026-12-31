import { existsSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Simul was called Atrium until 2026-12-31 and kept its state in `~/.atrium`. The first start under
 * the new name moves that directory to `~/.simul`. Nothing happens when the owner chose a home
 * themselves, or when `~/.simul` is already there. Returns whether it moved.
 */
export async function adoptOldHome(env: NodeJS.ProcessEnv = process.env, userHome: string = homedir()): Promise<boolean> {
  const [before, now] = [join(userHome, '.atrium'), join(userHome, '.simul')];
  if (env.SIMUL_HOME || existsSync(now) || !existsSync(before)) return false;
  await rename(before, now);
  return true;
}

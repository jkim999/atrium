/**
 * Node test setup: tests run the fake driver, never the real Claude Agent SDK, and never the
 * owner's real ~/.claude or ~/.atrium (loadConfig and SdkDriver also refuse both under VITEST).
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

process.env.ATRIUM_DRIVER = 'fake';
delete process.env.ATRIUM_ALLOW_REAL_SDK;

const real = [join(homedir(), '.claude'), join(homedir(), '.atrium')].map((p) => resolve(p));
for (const key of ['ATRIUM_CLAUDE_HOME', 'ATRIUM_HOME'] as const) {
  const v = process.env[key];
  if (v !== undefined && v !== '' && real.includes(resolve(v))) {
    throw new Error(`test setup: ${key} points at the real home ${v}`);
  }
}

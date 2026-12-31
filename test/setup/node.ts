/**
 * Node test setup: tests run the fake driver, never the real Claude Agent SDK, and never the
 * owner's real ~/.claude or ~/.simul (loadConfig and SdkDriver also refuse both under VITEST).
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

process.env.SIMUL_DRIVER = 'fake';
delete process.env.SIMUL_ALLOW_REAL_SDK;

const real = [join(homedir(), '.claude'), join(homedir(), '.simul')].map((p) => resolve(p));
for (const key of ['SIMUL_CLAUDE_HOME', 'SIMUL_HOME'] as const) {
  const v = process.env[key];
  if (v !== undefined && v !== '' && real.includes(resolve(v))) {
    throw new Error(`test setup: ${key} points at the real home ${v}`);
  }
}

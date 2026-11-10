import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isTestRuntime } from './run/real-sdk-guard';

export type Config = {
  claudeHome: string;
  atriumHome: string;
  port: number;
  driver: 'sdk' | 'fake';
};

const DEFAULT_PORT = 4317;

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`ATRIUM_PORT must be an integer from 1 to 65535, got "${raw}"`);
  }
  return n;
}

function parseDriver(raw: string | undefined): Config['driver'] {
  if (raw === undefined || raw === '' || raw === 'sdk') return 'sdk';
  if (raw === 'fake') return 'fake';
  throw new Error(`ATRIUM_DRIVER must be "sdk" or "fake", got "${raw}"`);
}

/** Under a test runner neither home may be the owner's real one, whether by default or by env. */
function assertTestHomes(config: Config): void {
  const real = [join(homedir(), '.claude'), join(homedir(), '.atrium')].map((p) => resolve(p));
  for (const home of [config.claudeHome, config.atriumHome]) {
    if (real.includes(resolve(home))) {
      throw new Error(`atrium: under a test runner ${home} must not be used; point ATRIUM_CLAUDE_HOME and ATRIUM_HOME at temp dirs`);
    }
  }
}

/** `runtime` is the process environment the guard checks (separate so the defaults stay testable). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, runtime: NodeJS.ProcessEnv = process.env): Config {
  const config: Config = {
    claudeHome: env.ATRIUM_CLAUDE_HOME || join(homedir(), '.claude'),
    atriumHome: env.ATRIUM_HOME || join(homedir(), '.atrium'),
    port: parsePort(env.ATRIUM_PORT),
    driver: parseDriver(env.ATRIUM_DRIVER),
  };
  if (isTestRuntime(runtime)) assertTestHomes(config);
  return config;
}

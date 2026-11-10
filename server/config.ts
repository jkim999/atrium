import { homedir } from 'node:os';
import { join } from 'node:path';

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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    claudeHome: env.ATRIUM_CLAUDE_HOME || join(homedir(), '.claude'),
    atriumHome: env.ATRIUM_HOME || join(homedir(), '.atrium'),
    port: parsePort(env.ATRIUM_PORT),
    driver: parseDriver(env.ATRIUM_DRIVER),
  };
}

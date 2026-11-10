/**
 * Tests must never reach the real Claude Agent SDK: a real call starts Claude Code on the owner's
 * account with their real ~/.claude. Every path that would call the SDK goes through this guard.
 */
export function isTestRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.VITEST !== undefined && env.VITEST !== '') || env.NODE_ENV === 'test';
}

export function assertRealSdkAllowed(what: string, env: NodeJS.ProcessEnv = process.env): void {
  if (isTestRuntime(env) && env.ATRIUM_ALLOW_REAL_SDK !== '1') {
    throw new Error(
      `atrium: refusing to ${what} through the real Claude Agent SDK under a test runner ` +
        '(use the fake driver: ATRIUM_DRIVER=fake, or set ATRIUM_ALLOW_REAL_SDK=1 deliberately)',
    );
  }
}

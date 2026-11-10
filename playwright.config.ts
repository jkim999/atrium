/**
 * End-to-end tests on the fake driver. One server per run on port 4399, against a fresh
 * synthetic Claude home and Atrium home in a temp directory (never ~/.claude or ~/.atrium).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { writeDemoHome } from './scripts/demo-home';

export const E2E_PORT = 4399;

// The config is evaluated again in each worker; the root made by the main process is inherited.
const ROOT_KEY = 'ATRIUM_E2E_ROOT';
if (process.env[ROOT_KEY] === undefined) {
  const root = mkdtempSync(join(tmpdir(), 'atrium-e2e-'));
  writeDemoHome(root);
  process.env[ROOT_KEY] = root;
}
const root = process.env[ROOT_KEY] as string;

/**
 * The suite runs with reduced motion, so no assertion waits on an animation.
 * `ATRIUM_E2E_MOTION=on npm run e2e` runs it with motion enabled instead, to
 * prove the animated product passes the same flows.
 */
const reducedMotion = process.env.ATRIUM_E2E_MOTION === 'on' ? 'no-preference' : 'reduce';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    reducedMotion,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    command: 'npm run build && tsx server/main.ts',
    url: `http://127.0.0.1:${E2E_PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      ATRIUM_DRIVER: 'fake',
      ATRIUM_PORT: String(E2E_PORT),
      ATRIUM_CLAUDE_HOME: join(root, 'claude'),
      ATRIUM_HOME: join(root, 'atrium'),
      NODE_OPTIONS: '--max-semi-space-size=2',
      NODE_ENV: 'production',
    },
  },
});

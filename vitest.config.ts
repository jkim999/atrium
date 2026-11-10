import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const alias = { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) };

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['shared/**', 'server/**'],
      // The SDK driver needs a live model; main.ts is the process entry (spawned in its own test).
      exclude: ['server/run/sdk-driver.ts', 'server/main.ts'],
    },
    projects: [
      {
        resolve: { alias },
        test: { name: 'node', environment: 'node', include: ['test/**/*.test.ts'], setupFiles: ['test/setup/node.ts'] },
      },
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['web/src/**/*.test.tsx'],
          setupFiles: ['web/src/test-setup.ts'],
        },
      },
    ],
  },
});

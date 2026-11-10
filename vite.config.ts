import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export const sharedAlias = fileURLToPath(new URL('./shared', import.meta.url));

export default defineConfig({
  root: 'web',
  plugins: [react()],
  resolve: { alias: { '@shared': sharedAlias } },
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4317',
      '/ws': { target: 'ws://127.0.0.1:4317', ws: true },
    },
  },
});

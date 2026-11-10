import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { CanvasStore } from '../../../server/canvas/store';

export const SID = '11111111-2222-4333-8444-555555555555';

export const DIAGRAM = {
  title: 'Auth flow',
  nodes: [
    { id: 'gw', label: 'Gateway', kind: 'service' },
    { id: 'db', label: 'DB', kind: 'store' },
  ],
  edges: [{ from: 'gw', to: 'db', label: 'query' }],
};

export function tempStore(): { store: CanvasStore; home: string; cleanup(): void } {
  const home = mkdtempSync(join(tmpdir(), 'atrium-canvas-'));
  vi.stubEnv('ATRIUM_HOME', home);
  vi.stubEnv('ATRIUM_CLAUDE_HOME', join(home, 'claude'));
  return { store: new CanvasStore(home), home, cleanup: () => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); } };
}

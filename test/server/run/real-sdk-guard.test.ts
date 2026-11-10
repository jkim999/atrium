import { afterEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ query: vi.fn(), renameSession: vi.fn() }));
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  query: sdk.query,
  renameSession: sdk.renameSession,
}));

import { startServer } from '../../../server/main';
import { SdkDriver } from '../../../server/run/sdk-driver';
import { assertRealSdkAllowed } from '../../../server/run/real-sdk-guard';
import { makeHomes, standardHome } from '../../fixtures/homes';
import { until } from '../http/helpers';

const startOptions = {
  cwd: '/tmp', permissionMode: 'default', systemAppend: '', tools: [], onPermission: () => Promise.reject(new Error('no')),
} as never;

afterEach(() => {
  vi.unstubAllEnvs();
  sdk.query.mockReset();
});

describe('the real Agent SDK under a test runner', () => {
  it('SdkDriver.start and oneShot refuse with a clear error and never call query', async () => {
    const d = new SdkDriver();
    expect(() => d.start(startOptions)).toThrow(/refusing to start a session through the real Claude Agent SDK/);
    await expect(d.oneShot({ prompt: 'x', model: 'haiku' } as never)).rejects.toThrow(/ATRIUM_DRIVER=fake/);
    expect(sdk.query).not.toHaveBeenCalled();
  });

  it('the default query is the guarded one, also when constructed explicitly with it', async () => {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    expect(() => new SdkDriver(query).start(startOptions)).toThrow(/refusing/);
    expect(sdk.query).not.toHaveBeenCalled();
  });

  it('allows only an explicit ATRIUM_ALLOW_REAL_SDK=1', () => {
    expect(() => assertRealSdkAllowed('x', { VITEST: 'true' })).toThrow();
    expect(() => assertRealSdkAllowed('x', { NODE_ENV: 'test' })).toThrow();
    expect(() => assertRealSdkAllowed('x', { VITEST: 'true', ATRIUM_ALLOW_REAL_SDK: '1' })).not.toThrow();
    expect(() => assertRealSdkAllowed('x', {})).not.toThrow();
  });

  it('a server started with the driver unset never reaches query (detail, summary, continue)', async () => {
    const homes = makeHomes();
    const ids = standardHome(homes.claudeHome);
    vi.stubEnv('ATRIUM_DRIVER', '');
    vi.stubEnv('ATRIUM_CLAUDE_HOME', homes.claudeHome);
    vi.stubEnv('ATRIUM_HOME', homes.atriumHome);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const running = await startServer({ claudeHome: homes.claudeHome, atriumHome: homes.atriumHome, port: 0 });
    try {
      const auth = { authorization: `Bearer ${running.token}`, host: `127.0.0.1:${running.port}` };
      const id = Object.values(ids)[0]!;
      await until(() => running.index.get(id) !== null);
      await fetch(`${running.url}/api/sessions/${id}`, { headers: auth });
      await fetch(`${running.url}/api/sessions/${id}/summary`, { method: 'POST', headers: auth });
      const cont = await fetch(`${running.url}/api/sessions/${id}/continue`, { method: 'POST', headers: auth });
      expect(cont.ok).toBe(false);
      await new Promise((r) => setTimeout(r, 100));
      expect(sdk.query).not.toHaveBeenCalled();
    } finally {
      await running.close();
      errors.mockRestore();
      warns.mockRestore();
      homes.cleanup();
    }
  });
});

import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { makeHomes, type Homes } from '../../fixtures/homes';

const children: ChildProcess[] = [];
const homesList: Homes[] = [];
afterEach(() => {
  for (const c of children.splice(0)) c.kill('SIGKILL');
  for (const h of homesList.splice(0)) h.cleanup();
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

function launch(port: number): { child: ChildProcess; out: () => string; exited: Promise<number | null> } {
  const homes = makeHomes();
  homesList.push(homes);
  const child = spawn('npx', ['tsx', 'server/main.ts'], {
    env: { ...process.env, ATRIUM_DRIVER: 'fake', ATRIUM_HOME: homes.atriumHome, ATRIUM_CLAUDE_HOME: homes.claudeHome, ATRIUM_PORT: String(port) },
  });
  children.push(child);
  let text = '';
  child.stdout?.on('data', (d) => (text += d));
  child.stderr?.on('data', (d) => (text += d));
  return { child, out: () => text, exited: new Promise((r) => child.once('exit', (code) => r(code))) };
}

async function waitFor(probe: () => boolean, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  while (!probe()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('server/main.ts as the entry module', () => {
  it('prints the launch URL, serves the API, and exits 0 on SIGINT', async () => {
    const port = await freePort();
    const { child, out, exited } = launch(port);
    await waitFor(() => /Atrium: http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]{64}/.test(out()));
    expect(out()).toContain(`Atrium: http://127.0.0.1:${port}/?t=`);
    const token = /\?t=([0-9a-f]{64})/.exec(out())![1];
    const res = await fetch(`http://127.0.0.1:${port}/api/sessions`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    child.kill('SIGINT');
    expect(await exited).toBe(0);
  }, 40000);

  it('says the port is in use and exits 1', async () => {
    const port = await freePort();
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(port, '127.0.0.1', r));
    try {
      const { out, exited } = launch(port);
      expect(await exited).toBe(1);
      expect(out()).toContain(`Port ${port} is in use. Set ATRIUM_PORT.`);
    } finally {
      blocker.close();
    }
  }, 40000);
});

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findTranscript } from '../../../server/claude/paths';
import { readRegistry } from '../../../server/claude/registry';
import { loadConfig } from '../../../server/config';
import { STANDARD_IDS, makeHomes, standardHome, writeRegistryEntry, type Homes } from '../../fixtures/homes';

const SID = '12345678-1234-4234-8234-123456789012';
let homes: Homes;
beforeEach(() => {
  homes = makeHomes();
});
afterEach(() => homes.cleanup());

describe('readRegistry', () => {
  it('returns this process as busy or not by status', async () => {
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, status: 'busy', name: 'n' });
    expect(await readRegistry(homes)).toMatchObject([{ pid: process.pid, busy: true, status: 'busy', name: 'n' }]);
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, status: 'shell' });
    const [proc] = await readRegistry(homes);
    expect(proc).toMatchObject({ busy: false, status: 'shell' });
  });

  it('drops dead pids and malformed files', async () => {
    writeRegistryEntry(homes.claudeHome, { pid: 999999, sessionId: SID, status: 'busy' });
    writeFileSync(join(homes.claudeHome, 'sessions', 'bad.json'), '{not json');
    writeFileSync(join(homes.claudeHome, 'sessions', 'shape.json'), '{"pid":"x"}');
    expect(await readRegistry(homes)).toEqual([]);
  });

  it('yields [] when the directory is missing', async () => {
    expect(await readRegistry(homes)).toEqual([]);
  });

  it('keeps an entry whose procStart matches and drops one that differs', async () => {
    const { execFileSync } = await import('node:child_process');
    const real = execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)]).toString().trim();
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, procStart: real });
    expect(await readRegistry(homes)).toHaveLength(1);
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, procStart: 'Mon Jan  1 00:00:00 2024' });
    expect(await readRegistry(homes)).toEqual([]);
  });

  it('keeps an entry with an unparseable procStart', async () => {
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, procStart: 'garbage' });
    expect(await readRegistry(homes)).toHaveLength(1);
  });
});

describe('findTranscript', () => {
  it('finds standard sessions, rejects bad ids and unknown ids', async () => {
    standardHome(homes.claudeHome);
    expect(await findTranscript(homes, STANDARD_IDS.plain)).toMatch(/-work-alpha\/1111.*\.jsonl$/);
    expect(await findTranscript(homes, '../etc/passwd')).toBeNull();
    expect(await findTranscript(homes, SID)).toBeNull();
  });
  it('returns null when projects/ is missing', async () => {
    mkdirSync(join(homes.claudeHome, 'x'));
    expect(await findTranscript(homes, SID)).toBeNull();
  });
});

describe('loadConfig', () => {
  it('uses env overrides', () => {
    expect(loadConfig({ ATRIUM_CLAUDE_HOME: '/c', ATRIUM_HOME: '/a', ATRIUM_PORT: '5000', ATRIUM_DRIVER: 'fake' })).toEqual({
      claudeHome: '/c', atriumHome: '/a', port: 5000, driver: 'fake',
    });
  });
  it('defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ port: 4317, driver: 'sdk' });
    expect(c.claudeHome.endsWith('.claude')).toBe(true);
    expect(c.atriumHome.endsWith('.atrium')).toBe(true);
  });
  it('rejects a bad port or driver', () => {
    expect(() => loadConfig({ ATRIUM_PORT: 'abc' })).toThrow();
    expect(() => loadConfig({ ATRIUM_DRIVER: 'x' })).toThrow();
  });
});

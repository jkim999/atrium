import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findTranscript } from '../../../server/claude/paths';
import { readRegistry, sameStart } from '../../../server/claude/registry';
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

  it('keeps an entry whose procStart matches ps (UTC) and drops one an hour off', async () => {
    const { execFileSync } = await import('node:child_process');
    const real = execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], {
      env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' },
    }).toString().trim();
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, procStart: real });
    expect(await readRegistry(homes)).toHaveLength(1);
    const d = new Date(Date.parse(`${real} UTC`) + 3600_000);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const p2 = (n: number) => String(n).padStart(2, '0');
    const shifted = `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${d.getUTCDate()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} ${d.getUTCFullYear()}`;
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, procStart: shifted });
    expect(await readRegistry(homes)).toEqual([]);
  });

  it('keeps an entry with an unparseable procStart', async () => {
    writeRegistryEntry(homes.claudeHome, { pid: process.pid, sessionId: SID, procStart: 'garbage' });
    expect(await readRegistry(homes)).toHaveLength(1);
  });
});

describe('sameStart', () => {
  it('treats equal UTC strings as the same', () => {
    expect(sameStart('Tue Nov 10 05:20:10 2026', 'Tue Nov 10 05:20:10 2026')).toBe(true);
    expect(sameStart('Tue Nov 10 05:20:10 2026', 'Tue Nov 10 05:20:11 2026')).toBe(true);
  });
  it('rejects a 5 second difference and an hour', () => {
    expect(sameStart('Tue Nov 10 05:20:10 2026', 'Tue Nov 10 05:20:15 2026')).toBe(false);
    expect(sameStart('Tue Nov 10 05:20:10 2026', 'Tue Nov 10 00:20:10 2026')).toBe(false);
  });
  it('handles a single-digit day with a double space', () => {
    expect(sameStart('Mon Oct  5 12:25:13 2026', 'Mon Oct  5 12:25:13 2026')).toBe(true);
    expect(sameStart('Mon Oct  5 12:25:13 2026', 'Mon Oct 5 12:25:13 2026')).toBe(true);
  });
  it('returns null for garbage', () => {
    expect(sameStart('garbage', 'Tue Nov 10 05:20:10 2026')).toBeNull();
    expect(sameStart('Tue Nov 10 05:20:10 2026', '')).toBeNull();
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
  it('never follows a symlinked transcript', async () => {
    standardHome(homes.claudeHome);
    mkdirSync(homes.atriumHome, { recursive: true });
    const dirs = readdirSync(join(homes.claudeHome, 'projects'));
    const outside = join(homes.atriumHome, 'elsewhere.jsonl');
    writeFileSync(outside, '{}\n');
    const id = 'abcdefab-abcd-4bcd-8bcd-abcdefabcdef';
    symlinkSync(outside, join(homes.claudeHome, 'projects', dirs[0]!, `${id}.jsonl`));
    expect(await findTranscript(homes, id)).toBeNull();
  });
});

describe('loadConfig', () => {
  it('uses env overrides', () => {
    expect(loadConfig({ ATRIUM_CLAUDE_HOME: '/c', ATRIUM_HOME: '/a', ATRIUM_PORT: '5000', ATRIUM_DRIVER: 'fake' })).toEqual({
      claudeHome: '/c', atriumHome: '/a', port: 5000, driver: 'fake',
    });
  });
  it('defaults', () => {
    const c = loadConfig({}, {});
    expect(c).toMatchObject({ port: 4317, driver: 'sdk' });
    expect(c.claudeHome.endsWith('.claude')).toBe(true);
    expect(c.atriumHome.endsWith('.atrium')).toBe(true);
  });
  it('refuses the real homes under a test runner', () => {
    expect(() => loadConfig({}, { VITEST: 'true' })).toThrow(/must not be used/);
    expect(() => loadConfig({ ATRIUM_CLAUDE_HOME: '/c' }, { NODE_ENV: 'test' })).toThrow(/must not be used/);
    expect(loadConfig({ ATRIUM_CLAUDE_HOME: '/c', ATRIUM_HOME: '/a' }, { VITEST: 'true' }).claudeHome).toBe('/c');
  });
  it('rejects a bad port or driver', () => {
    expect(() => loadConfig({ ATRIUM_PORT: 'abc' })).toThrow();
    expect(() => loadConfig({ ATRIUM_DRIVER: 'x' })).toThrow();
  });
});

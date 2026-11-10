import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEV_ALLOWED, bearerToken, checkHost, checkOrigin, ensureToken, tokenMatches } from '../../../server/http/auth';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atrium-auth-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('ensureToken', () => {
  it('creates 32 random bytes as hex with mode 0600 and reuses it', async () => {
    const a = await ensureToken(join(dir, 'home'));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(join(dir, 'home', 'token')).mode & 0o777).toBe(0o600);
    expect(await ensureToken(join(dir, 'home'))).toBe(a);
  });

  it('keeps the Atrium home owner-only (0700), also when it already existed wider', async () => {
    await ensureToken(join(dir, 'fresh'));
    expect(statSync(join(dir, 'fresh')).mode & 0o777).toBe(0o700);
    mkdirSync(join(dir, 'wide'), { mode: 0o755 });
    await ensureToken(join(dir, 'wide'));
    expect(statSync(join(dir, 'wide')).mode & 0o777).toBe(0o700);
  });

  it('replaces a malformed token file and tightens its mode', async () => {
    writeFileSync(join(dir, 'token'), 'garbage', { mode: 0o644 });
    const t = await ensureToken(dir);
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(dir, 'token'), 'utf8').trim()).toBe(t);
    expect(statSync(join(dir, 'token')).mode & 0o777).toBe(0o600);
  });

  it('tightens a loose mode on a valid token', async () => {
    const t = 'ab'.repeat(32);
    writeFileSync(join(dir, 'token'), t, { mode: 0o644 });
    expect(await ensureToken(dir)).toBe(t);
    expect(statSync(join(dir, 'token')).mode & 0o777).toBe(0o600);
  });
});

describe('tokenMatches', () => {
  it('matches equal strings only', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abc', 'abd')).toBe(false);
    expect(tokenMatches('abc', 'abcd')).toBe(false);
    expect(tokenMatches('', 'abc')).toBe(false);
    expect(tokenMatches(undefined, 'abc')).toBe(false);
  });
});

describe('checkHost / checkOrigin', () => {
  it('accepts only loopback names with the exact port', () => {
    expect(checkHost('127.0.0.1:4317', 4317)).toBe(true);
    expect(checkHost('localhost:4317', 4317)).toBe(true);
    expect(checkHost('LOCALHOST:4317', 4317)).toBe(true);
    for (const bad of ['evil.example', '127.0.0.1', '127.0.0.1:4318', '127.0.0.1.evil.example:4317', 'localhost:4317.evil.example', '[::1]:4317', '']) {
      expect(checkHost(bad, 4317)).toBe(false);
    }
    expect(checkHost(undefined, 4317)).toBe(false);
  });

  it('allows a missing Origin and rejects foreign, null and wrong-scheme ones', () => {
    expect(checkOrigin(undefined, 4317, [])).toBe(true);
    expect(checkOrigin('http://127.0.0.1:4317', 4317, [])).toBe(true);
    for (const bad of ['http://evil.example', 'null', 'https://127.0.0.1:4317', 'http://127.0.0.1:5173', 'http://127.0.0.1:4317.evil.example']) {
      expect(checkOrigin(bad, 4317, [])).toBe(false);
    }
  });

  it('accepts dev origins and hosts only when they are passed in', () => {
    expect(checkOrigin('http://localhost:5173', 4317, DEV_ALLOWED.origins)).toBe(true);
    expect(checkHost('127.0.0.1:5173', 4317, DEV_ALLOWED.hosts)).toBe(true);
    expect(checkHost('127.0.0.1:5173', 4317)).toBe(false);
  });
});

describe('bearerToken', () => {
  it('extracts the token from a Bearer header', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer abc')).toBe('abc');
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken('Bearer')).toBeNull();
    expect(bearerToken('Bearer a b')).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });
});

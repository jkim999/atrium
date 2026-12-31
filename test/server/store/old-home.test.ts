import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adoptOldHome } from '../../../server/store/old-home';

let user: string;
beforeEach(() => {
  user = mkdtempSync(join(tmpdir(), 'simul-old-home-'));
  mkdirSync(join(user, '.atrium'));
  writeFileSync(join(user, '.atrium', 'token'), 'kept');
});
afterEach(() => rmSync(user, { recursive: true, force: true }));

describe('adoptOldHome', () => {
  it('moves ~/.atrium to ~/.simul, once', async () => {
    expect(await adoptOldHome({}, user)).toBe(true);
    expect(readFileSync(join(user, '.simul', 'token'), 'utf8')).toBe('kept');
    expect(existsSync(join(user, '.atrium'))).toBe(false);
    expect(await adoptOldHome({}, user)).toBe(false);
  });

  it('leaves both alone when ~/.simul exists or the owner chose a home', async () => {
    expect(await adoptOldHome({ SIMUL_HOME: '/elsewhere' }, user)).toBe(false);
    mkdirSync(join(user, '.simul'));
    expect(await adoptOldHome({}, user)).toBe(false);
    expect(existsSync(join(user, '.atrium', 'token'))).toBe(true);
  });
});

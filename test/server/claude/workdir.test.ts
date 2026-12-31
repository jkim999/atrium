import { describe, expect, it } from 'vitest';
import { workDirOf } from '../../../server/claude/workdir';
import type { RawEntry } from '../../../server/claude/transcript';

const HOME = '/Users/sam';

/** `n` entries recorded in each directory, in the order given. */
function entriesIn(...runs: [cwd: string, n: number][]): RawEntry[] {
  return runs.flatMap(([cwd, n]) => Array.from({ length: n }, (): RawEntry => ({ type: 'assistant', cwd })));
}

describe('workDirOf', () => {
  it('is the only directory a session was ever in, the home directory included', () => {
    expect(workDirOf(entriesIn([`${HOME}/code/app`, 4]), HOME)).toBe(`${HOME}/code/app`);
    expect(workDirOf(entriesIn([HOME, 9]), HOME)).toBe(HOME);
  });

  it('is undefined when no entry records a directory', () => {
    expect(workDirOf([{ type: 'user' }, { type: 'ai-title', cwd: '/x' }], HOME)).toBeUndefined();
  });

  it('started at home, worked in a project: the project, wherever the shell stood last', () => {
    const entries = entriesIn([HOME, 30], [`${HOME}/Desktop/app`, 200], [`${HOME}/.claude/projects/-Users-sam/memory`, 12]);
    expect(workDirOf(entries, HOME)).toBe(`${HOME}/Desktop/app`);
  });

  it('time spent in subdirectories counts towards the project they are in', () => {
    const entries = entriesIn(
      [HOME, 32], [`${HOME}/Desktop/research`, 257], [`${HOME}/Desktop/research/lake`, 518], [`${HOME}/Desktop/research/lib`, 55], [`${HOME}/Desktop/other`, 38],
    );
    expect(workDirOf(entries, HOME)).toBe(`${HOME}/Desktop/research`);
  });

  it('a folder the shell only passed through on the way to its projects is not the project', () => {
    const entries = entriesIn([HOME, 70], [`${HOME}/Desktop/calibration`, 3338], [`${HOME}/Desktop/calibration/data`, 80], [`${HOME}/Desktop`, 3]);
    expect(workDirOf(entries, HOME)).toBe(`${HOME}/Desktop/calibration`);
  });

  it('a directory whose name merely starts like another is not inside it', () => {
    const entries = entriesIn([`${HOME}/code/app`, 10], [`${HOME}/code/app-old`, 40]);
    expect(workDirOf(entries, HOME)).toBe(`${HOME}/code/app-old`);
  });

  it('with nothing but home and its parents, the one used most', () => {
    expect(workDirOf(entriesIn([HOME, 5], ['/Users', 2]), HOME)).toBe(HOME);
  });

  it('a trailing slash does not make a second directory', () => {
    const entries = entriesIn([`${HOME}/a/`, 3], [`${HOME}/a`, 3], [`${HOME}/b`, 5]);
    expect(workDirOf(entries, `${HOME}/`)).toBe(`${HOME}/a`);
  });

  it('link-only stubs and title lines do not count', () => {
    const entries: RawEntry[] = [
      ...entriesIn([`${HOME}/a`, 2]),
      ...Array.from({ length: 5 }, (): RawEntry => ({ type: 'ai-title', cwd: `${HOME}/b` })),
    ];
    expect(workDirOf(entries, HOME)).toBe(`${HOME}/a`);
  });
});

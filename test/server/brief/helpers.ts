import { afterAll, beforeAll, vi } from 'vitest';
import { activeChain } from '../../../server/claude/chain';
import { findTranscript } from '../../../server/claude/paths';
import { TranscriptReader, type RawEntry } from '../../../server/claude/transcript';
import type { TranscriptBuilder } from '../../fixtures/builder';
import { STANDARD_IDS, makeHomes, standardHome, type Homes, type StandardName } from '../../fixtures/homes';

export type Loaded = { entries: RawEntry[]; chain: RawEntry[]; unreadable: number };

/** Temp homes with the standard sessions, env pointed at them for the file's lifetime. */
export function useStandardHome(): () => Homes {
  let homes: Homes | undefined;
  beforeAll(() => {
    homes = makeHomes();
    vi.stubEnv('ATRIUM_CLAUDE_HOME', homes.claudeHome);
    vi.stubEnv('ATRIUM_HOME', homes.atriumHome);
    standardHome(homes.claudeHome);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    homes?.cleanup();
  });
  return () => {
    if (homes === undefined) throw new Error('homes not ready');
    return homes;
  };
}

/** Read a standard session through TranscriptReader and activeChain, as production does. */
export async function loadStandard(homes: Homes, name: StandardName): Promise<Loaded> {
  const path = await findTranscript(homes, STANDARD_IDS[name]);
  if (path === null) throw new Error(`no transcript for ${name}`);
  const { entries, unreadable } = await new TranscriptReader(path).read();
  return { entries, chain: activeChain(entries), unreadable };
}

/** Parse a builder's lines in memory (no file) and take the active chain. */
export function fromBuilder(b: TranscriptBuilder): Loaded {
  const entries = b.lines().map((l) => JSON.parse(l) as RawEntry);
  return { entries, chain: activeChain(entries), unreadable: 0 };
}

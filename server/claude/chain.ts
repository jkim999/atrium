import type { RawEntry } from './transcript';

const CHAIN_TYPES: ReadonlySet<string> = new Set(['user', 'assistant', 'system']);

/**
 * The active chain (spec 5.1): from the newest top-level entry that has a uuid,
 * walk `parentUuid` back to the root (bridging a compact boundary through its
 * `logicalParentUuid`), then reverse. Sidechain entries are never on the chain.
 * Link-only stubs (attachments etc.) are walked through but not returned: the result
 * holds only user/assistant/system entries. "Newest" is file order, not timestamp
 * (timestamps are out of order within real files).
 */
export function activeChain(entries: RawEntry[]): RawEntry[] {
  const byUuid = new Map<string, RawEntry>();
  let newest: RawEntry | undefined;
  for (const e of entries) {
    if (e.uuid === undefined || e.isSidechain === true) continue;
    byUuid.set(e.uuid, e);
    newest = e;
  }
  const reversed: RawEntry[] = [];
  const seen = new Set<string>();
  let cursor: RawEntry | undefined = newest;
  while (cursor?.uuid !== undefined && !seen.has(cursor.uuid)) {
    seen.add(cursor.uuid);
    reversed.push(cursor);
    const next: string | null | undefined = cursor.parentUuid ?? cursor.logicalParentUuid;
    cursor = next ? byUuid.get(next) : undefined;
  }
  return reversed.reverse().filter((e) => CHAIN_TYPES.has(e.type));
}

export type TranscriptMeta = {
  aiTitle?: string;
  customTitle?: string;
  cwd?: string;
  branch?: string;
  entrypoint?: string;
  firstAt?: number;
  lastAt?: number;
};

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** Title, location and time-span facts, scanned over every entry (not only the chain). */
export function metaOf(entries: RawEntry[]): TranscriptMeta {
  let meta: TranscriptMeta = {};
  for (const e of entries) {
    const at = e.timestamp === undefined ? NaN : Date.parse(e.timestamp);
    const patch: TranscriptMeta = {};
    if (e.type === 'ai-title') patch.aiTitle = str(e.aiTitle);
    if (e.type === 'custom-title') patch.customTitle = str(e.customTitle);
    if (e.type !== 'ai-title' && e.type !== 'custom-title') {
      patch.cwd = str(e.cwd);
      patch.branch = str(e.gitBranch);
      if (meta.entrypoint === undefined) patch.entrypoint = str(e.entrypoint);
    }
    if (!Number.isNaN(at)) {
      patch.firstAt = meta.firstAt === undefined ? at : Math.min(meta.firstAt, at);
      patch.lastAt = meta.lastAt === undefined ? at : Math.max(meta.lastAt, at);
    }
    meta = { ...meta, ...definedOnly(patch) };
  }
  return meta;
}

function definedOnly(patch: TranscriptMeta): TranscriptMeta {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as TranscriptMeta;
}

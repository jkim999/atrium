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
  const chain = reversed.reverse().filter((e) => CHAIN_TYPES.has(e.type));
  return withParallelResults(chain, entries, seen);
}

type Block = { type?: string; id?: string; tool_use_id?: string };

function blocksOf(e: RawEntry): Block[] {
  const content = (e.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) ? (content as Block[]) : [];
}

const messageId = (e: RawEntry): unknown => (e.message as { id?: unknown } | undefined)?.id;

/** The tool_use ids an off-chain entry answers, or null when it is anything but pure tool results. */
function resultIds(e: RawEntry): string[] | null {
  if (e.type !== 'user') return null;
  const blocks = blocksOf(e);
  if (blocks.length === 0 || blocks.some((b) => b.type !== 'tool_result' || typeof b.tool_use_id !== 'string')) return null;
  return blocks.map((b) => b.tool_use_id as string);
}

/**
 * A parallel tool batch is written as one assistant entry per tool_use, chained, with each result
 * parented to its own tool_use. Only the last result is on the parent walk; the others are
 * siblings. Adopt those: an off-chain entry of pure tool results whose parent is on the chain and
 * whose calls have no result on the chain yet. They go after the batch (the run of assistant
 * entries of the same message), in file order.
 */
function withParallelResults(chain: RawEntry[], entries: RawEntry[], onChain: ReadonlySet<string>): RawEntry[] {
  const answered = new Set(chain.flatMap((e) => (e.type === 'user' ? blocksOf(e).map((b) => b.tool_use_id) : [])));
  const adopted = new Map<string, RawEntry[]>();
  for (const e of entries) {
    if (e.uuid === undefined || onChain.has(e.uuid) || e.isSidechain === true || !e.parentUuid) continue;
    const ids = resultIds(e);
    if (ids === null || !onChain.has(e.parentUuid) || ids.some((id) => answered.has(id))) continue;
    for (const id of ids) answered.add(id);
    adopted.set(e.parentUuid, [...(adopted.get(e.parentUuid) ?? []), e]);
  }
  if (adopted.size === 0) return chain;
  const out: RawEntry[] = [];
  let held: RawEntry[] = [];
  chain.forEach((e, i) => {
    out.push(e);
    held = [...held, ...(adopted.get(e.uuid as string) ?? [])];
    const next = chain[i + 1];
    const batchContinues = next?.type === 'assistant' && e.type === 'assistant' && messageId(next) === messageId(e);
    if (held.length > 0 && !batchContinues) {
      out.push(...held);
      held = [];
    }
  });
  return out;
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

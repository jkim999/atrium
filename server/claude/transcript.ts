import { open, stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';

export type RawEntry = {
  type: string;
  uuid?: string;
  parentUuid?: string | null;
  logicalParentUuid?: string;
  timestamp?: string;
  [key: string]: unknown;
};

const KEPT_TYPES: ReadonlySet<string> = new Set([
  'user',
  'assistant',
  'system',
  'ai-title',
  'custom-title',
  'last-prompt',
]);

const TYPE_PREFIX = '{"type":"';

/**
 * Cheap pre-parse decision: lines that begin `{"type":"<x>"` with an ignored type
 * are skipped without JSON.parse (the file is full of large api-request blobs).
 */
function ignoredByPrefix(line: string): boolean {
  if (!line.startsWith(TYPE_PREFIX)) return false;
  const end = line.indexOf('"', TYPE_PREFIX.length);
  if (end === -1) return false;
  return !KEPT_TYPES.has(line.slice(TYPE_PREFIX.length, end));
}

const ATTACHMENT_TAIL = '"type":"attachment","uuid":"';
const ATTACHMENT_PARENT = /^\{"parentUuid":(null|"([^"]*)"),"isSidechain":(true|false),/;

/**
 * Attachment lines carry a uuid and sit inside the parent chain but can be huge.
 * Their `type` and `uuid` come after the payload, so find them from the tail and
 * read parentUuid/isSidechain from the head, without JSON.parse.
 */
function attachmentStub(line: string): RawEntry | null {
  if (!line.startsWith('{"parentUuid":')) return null;
  const at = line.lastIndexOf(ATTACHMENT_TAIL);
  if (at === -1) return null;
  const start = at + ATTACHMENT_TAIL.length;
  const uuid = line.slice(start, line.indexOf('"', start));
  const head = ATTACHMENT_PARENT.exec(line);
  if (uuid === '' || head === null) return null;
  return {
    type: 'attachment',
    uuid,
    parentUuid: head[2] ?? null,
    isSidechain: head[3] === 'true',
    linkOnly: true,
  };
}

/** Link fields of an ignored entry that has a uuid; the rest is dropped. */
function linkStub(value: Record<string, unknown>, type: string): RawEntry {
  const stub: RawEntry = { type, uuid: value.uuid as string, linkOnly: true };
  for (const key of ['parentUuid', 'logicalParentUuid', 'isSidechain'] as const) {
    if (value[key] !== undefined) (stub as Record<string, unknown>)[key] = value[key];
  }
  return stub;
}

/**
 * - kept types: the full entry.
 * - ignored types without a uuid: 'skip' (prefix check first, so bulky api-request
 *   lines are never parsed).
 * - ignored types with a uuid (e.g. attachment): a link-only stub (`linkOnly: true`)
 *   so the parent chain can walk through it.
 */
export function parseLine(line: string): RawEntry | 'skip' | 'bad' {
  if (ignoredByPrefix(line)) return 'skip';
  const stub = attachmentStub(line);
  if (stub !== null) return stub;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return 'bad';
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'bad';
  const obj = value as Record<string, unknown>;
  const type = obj.type;
  if (typeof type !== 'string') return 'bad';
  if (KEPT_TYPES.has(type)) return obj as RawEntry;
  return typeof obj.uuid === 'string' ? linkStub(obj, type) : 'skip';
}

function isCompleteJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * `entries` holds kept entries plus link-only stubs (`linkOnly: true`) for ignored
 * types that have a uuid. `missing` is true when the file does not exist.
 */
export type ReadResult = {
  entries: RawEntry[];
  unreadable: number;
  changed: boolean;
  missing: boolean;
};

type Consumed = { entries: RawEntry[]; unreadable: number };

function consumeLines(lines: string[]): Consumed {
  const entries: RawEntry[] = [];
  let unreadable = 0;
  for (const line of lines) {
    if (line.trim() === '') continue;
    const parsed = parseLine(line);
    if (parsed === 'bad') unreadable += 1;
    else if (parsed !== 'skip') entries.push(parsed);
  }
  return { entries, unreadable };
}

const CHUNK_BYTES = 1024 * 1024;

/**
 * Incremental reader: remembers its byte offset, buffers a trailing partial line,
 * reads in bounded chunks, and starts over when the file shrinks, is replaced
 * (inode change, or same size with a new mtime) or disappears. `read()` returns
 * everything read so far; a missing file yields an empty result with `missing: true`
 * and never throws.
 */
export class TranscriptReader {
  private offset = 0;
  private pending: Buffer = Buffer.alloc(0);
  private entries: RawEntry[] = [];
  private unreadable = 0;
  private ino = -1;
  private mtimeMs = 0;

  constructor(private readonly path: string) {}

  async read(): Promise<ReadResult> {
    let st: Stats;
    try {
      st = await stat(this.path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return this.vanished();
      throw err;
    }
    let changed = false;
    if (this.wasReplaced(st)) {
      changed = this.hasContent();
      this.restart();
    }
    this.ino = st.ino;
    this.mtimeMs = st.mtimeMs;
    try {
      if (st.size > this.offset && (await this.consume(st.size))) changed = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return this.vanished();
      throw err;
    }
    return { entries: this.entries, unreadable: this.unreadable, changed, missing: false };
  }

  private hasContent(): boolean {
    return this.entries.length > 0 || this.unreadable > 0;
  }

  private wasReplaced(st: Stats): boolean {
    if (this.offset === 0) return false;
    if (st.size < this.offset) return true;
    if (this.ino !== -1 && st.ino !== this.ino) return true;
    return st.size === this.offset && st.mtimeMs !== this.mtimeMs;
  }

  private restart(): void {
    this.offset = 0;
    this.pending = Buffer.alloc(0);
    this.entries = [];
    this.unreadable = 0;
  }

  private vanished(): ReadResult {
    const changed = this.hasContent();
    this.restart();
    this.ino = -1;
    return { entries: [], unreadable: 0, changed, missing: true };
  }

  private async consume(size: number): Promise<boolean> {
    const handle = await open(this.path, 'r');
    let changed = false;
    try {
      while (this.offset < size) {
        const buf = Buffer.alloc(Math.min(CHUNK_BYTES, size - this.offset));
        const { bytesRead } = await handle.read(buf, 0, buf.length, this.offset);
        if (bytesRead === 0) break;
        this.offset += bytesRead;
        if (this.ingest(buf.subarray(0, bytesRead), this.offset >= size)) changed = true;
      }
    } finally {
      await handle.close();
    }
    return changed;
  }

  /** Returns true when entries or the unreadable count changed. */
  private ingest(chunk: Buffer, isLast: boolean): boolean {
    const data = Buffer.concat([this.pending, chunk]);
    const lastNewline = data.lastIndexOf(0x0a);
    const lines = data.subarray(0, lastNewline + 1).toString('utf8').split('\n');
    let tail = data.subarray(lastNewline + 1);
    // A final line without its newline is accepted only when it already parses.
    if (isLast && tail.length > 0) {
      const text = tail.toString('utf8');
      if (isCompleteJson(text)) {
        lines.push(text);
        tail = Buffer.alloc(0);
      }
    }
    this.pending = Buffer.from(tail);
    const { entries, unreadable } = consumeLines(lines);
    if (entries.length === 0 && unreadable === 0) return false;
    this.entries = [...this.entries, ...entries];
    this.unreadable += unreadable;
    return true;
  }
}

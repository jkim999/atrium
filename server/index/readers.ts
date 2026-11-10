import { open, stat } from 'node:fs/promises';
import { parseLine, TranscriptReader, type RawEntry, type ReadResult } from '../claude/transcript';

export const BIG_FILE_BYTES = 64 * 1024 * 1024;
export const TAIL_BYTES = 8 * 1024 * 1024;
export const READER_LRU = 200;

export type Reader = { read(): Promise<ReadResult> };

async function readRange(path: string, start: number, end: number): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buf = Buffer.alloc(end - start);
    const { bytesRead } = await handle.read(buf, 0, buf.length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Reader for files above BIG_FILE_BYTES: the first read takes only the last
 * TAIL_BYTES (dropping the partial first line); later reads are incremental.
 */
export class TailReader implements Reader {
  private offset = -1;
  private pending: Buffer = Buffer.alloc(0);
  private entries: RawEntry[] = [];
  private unreadable = 0;

  constructor(private readonly path: string) {}

  async read(): Promise<ReadResult> {
    let size: number;
    try {
      size = (await stat(this.path)).size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      const changed = this.entries.length > 0;
      this.reset();
      return { entries: [], unreadable: 0, changed, missing: true };
    }
    let changed = false;
    if (this.offset > size) {
      this.reset();
      changed = true;
    }
    if (this.offset < 0) changed = (await this.first(size)) || changed;
    else if (size > this.offset) changed = (await this.more(size)) || changed;
    return { entries: this.entries, unreadable: this.unreadable, changed, missing: false };
  }

  private reset(): void {
    this.offset = -1;
    this.pending = Buffer.alloc(0);
    this.entries = [];
    this.unreadable = 0;
  }

  private async first(size: number): Promise<boolean> {
    const start = Math.max(0, size - TAIL_BYTES);
    const data = await readRange(this.path, start, size);
    this.offset = size;
    if (start === 0) return this.ingest(data);
    const firstNewline = data.indexOf(0x0a);
    return firstNewline === -1 ? false : this.ingest(data.subarray(firstNewline + 1));
  }

  private async more(size: number): Promise<boolean> {
    const from = this.offset;
    const data = await readRange(this.path, from, size);
    this.offset = from + data.length;
    return this.ingest(data);
  }

  private ingest(chunk: Buffer): boolean {
    const data = Buffer.concat([this.pending, chunk]);
    const lastNewline = data.lastIndexOf(0x0a);
    this.pending = Buffer.from(data.subarray(lastNewline + 1));
    const lines = data.subarray(0, lastNewline + 1).toString('utf8').split('\n');
    const fresh: RawEntry[] = [];
    let bad = 0;
    for (const line of lines) {
      if (line.trim() === '') continue;
      const parsed = parseLine(line);
      if (parsed === 'bad') bad += 1;
      else if (parsed !== 'skip') fresh.push(parsed);
    }
    if (fresh.length === 0 && bad === 0) return false;
    this.entries = [...this.entries, ...fresh];
    this.unreadable += bad;
    return true;
  }
}

const CHUNK = 64 * 1024;
const pool: Buffer[] = [];

type Block = Record<string, unknown>;

function slimBlock(b: unknown): unknown {
  if (typeof b !== 'object' || b === null) return b;
  const block = b as Block;
  if (block.type === 'tool_result') return { type: 'tool_result', tool_use_id: block.tool_use_id, is_error: block.is_error, content: '' };
  if (block.type === 'thinking') return { type: 'thinking' };
  return b;
}

/**
 * The brief needs a tool result only for its id and error flag, and never reads
 * thinking text or the top-level `toolUseResult` payload. The index drops those
 * bulky parts from entries it does not retain; retained readers keep everything.
 */
export function slimEntry(e: RawEntry): RawEntry {
  const { toolUseResult: _dropped, ...rest } = e;
  const message = rest.message as { content?: unknown } | undefined;
  if (message === undefined || !Array.isArray(message.content)) return rest as RawEntry;
  return { ...rest, message: { ...message, content: message.content.map(slimBlock) } } as RawEntry;
}

function lineEntries(text: string): { entries: RawEntry[]; bad: number } {
  const entries: RawEntry[] = [];
  let bad = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const parsed = parseLine(line);
    if (parsed === 'bad') bad += 1;
    else if (parsed !== 'skip') entries.push(parsed.linkOnly === true ? parsed : slimEntry(parsed));
  }
  return { entries, bad };
}

function completeJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * One-shot full read for sessions the index does not retain. Streams the file
 * through a pooled, reused 1 MB buffer (fresh buffers per read were what kept the
 * process RSS high after the entries were released). Files above BIG_FILE_BYTES
 * are read from their last TAIL_BYTES only. The caller owns the returned entries.
 */
export async function readOnce(path: string, size?: number): Promise<ReadResult> {
  let handle;
  try {
    handle = await open(path, 'r');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { entries: [], unreadable: 0, changed: false, missing: true };
    throw err;
  }
  const buf = pool.pop() ?? Buffer.allocUnsafe(CHUNK);
  try {
    const total = size ?? (await handle.stat()).size;
    let pos = total > BIG_FILE_BYTES ? total - TAIL_BYTES : 0;
    let skipFirst = pos > 0;
    let parts: Buffer[] = [];
    const entries: RawEntry[] = [];
    let unreadable = 0;
    while (pos < total) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, total - pos), pos);
      if (bytesRead === 0) break;
      pos += bytesRead;
      const chunk = buf.subarray(0, bytesRead);
      const nl = chunk.lastIndexOf(0x0a);
      if (nl === -1) {
        parts.push(Buffer.from(chunk));
        continue;
      }
      // Join a long line once, when its newline arrives, instead of re-copying per chunk.
      const complete = Buffer.concat([...parts, chunk.subarray(0, nl + 1)]);
      parts = nl + 1 < chunk.length ? [Buffer.from(chunk.subarray(nl + 1))] : [];
      let text = complete.toString('utf8');
      if (skipFirst) {
        const first = text.indexOf('\n');
        if (first === -1) continue;
        text = text.slice(first + 1);
        skipFirst = false;
      }
      const got = lineEntries(text);
      for (const e of got.entries) entries.push(e);
      unreadable += got.bad;
    }
    const tail = skipFirst ? '' : Buffer.concat(parts).toString('utf8');
    if (tail.trim() !== '' && completeJson(tail)) {
      const got = lineEntries(tail);
      entries.push(...got.entries);
      unreadable += got.bad;
    }
    return { entries, unreadable, changed: true, missing: false };
  } finally {
    pool.push(buf);
    await handle.close();
  }
}

/** A tail reader for huge files, the plain incremental reader otherwise. */
export function createReader(path: string, size: number): Reader {
  return size > BIG_FILE_BYTES ? new TailReader(path) : new TranscriptReader(path);
}

/** One reader per session id, least recently used evicted beyond `limit`. */
export class ReaderCache {
  private readonly map = new Map<string, Reader>();

  constructor(private readonly limit: number = READER_LRU) {}

  get(id: string, path: string, size: number): Reader {
    const hit = this.map.get(id);
    this.map.delete(id);
    const reader = hit ?? createReader(path, size);
    this.map.set(id, reader);
    const oldest = this.map.keys().next();
    if (this.map.size > this.limit && !oldest.done) this.map.delete(oldest.value);
    return reader;
  }

  delete(id: string): void {
    this.map.delete(id);
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  get size(): number {
    return this.map.size;
  }
}

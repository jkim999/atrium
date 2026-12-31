import { open, stat, type FileHandle } from 'node:fs/promises';
import { parseLine, TranscriptReader, type RawEntry, type ReadResult } from '../claude/transcript';

export const BIG_FILE_BYTES = 64 * 1024 * 1024;
export const TAIL_BYTES = 8 * 1024 * 1024;
export const READER_LRU = 200;

/**
 * A transcript above `bigBytes` is read in two parts: its last `tailBytes` as any other file,
 * and everything before that as a skeleton (see `skeletonEntry`), read once and kept.
 */
export type BigLimits = { bigBytes: number; tailBytes: number };
export const BIG_LIMITS: BigLimits = { bigBytes: BIG_FILE_BYTES, tailBytes: TAIL_BYTES };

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
 * Reader for files above the big-file limit. The first read takes the skeleton of the early part
 * (kept by `headOf`, shared with `readOnce`) and the last `tailBytes` in full; later reads are
 * incremental. Every turn of the session is there; only the bulk of the early ones is not.
 */
export class TailReader implements Reader {
  private offset = -1;
  private pending: Buffer = Buffer.alloc(0);
  private entries: RawEntry[] = [];
  private unreadable = 0;

  constructor(private readonly path: string, private readonly limits: BigLimits = BIG_LIMITS) {}

  async read(): Promise<ReadResult> {
    let size: number;
    let ino: number;
    try {
      ({ size, ino } = await stat(this.path));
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
    if (this.offset < 0) changed = (await this.first(size, ino)) || changed;
    else if (size > this.offset) changed = (await this.more(size)) || changed;
    return { entries: this.entries, unreadable: this.unreadable, changed, missing: false };
  }

  private reset(): void {
    this.offset = -1;
    this.pending = Buffer.alloc(0);
    this.entries = [];
    this.unreadable = 0;
  }

  private async first(size: number, ino: number): Promise<boolean> {
    const head = await headOf(this.path, size, ino, this.limits);
    const data = await readRange(this.path, head?.cut ?? 0, size);
    this.offset = size;
    this.entries = head === null ? [] : [...head.entries];
    this.unreadable = head?.unreadable ?? 0;
    const tailChanged = this.ingest(data);
    return tailChanged || this.entries.length > 0 || this.unreadable > 0;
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

/** A string in a skeleton entry's tool input is cut to this many characters. */
export const SKELETON_STRING_MAX = 2000;

function capStrings(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > SKELETON_STRING_MAX ? `${value.slice(0, SKELETON_STRING_MAX)}…` : value;
  if (depth > 6 || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((v) => capStrings(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, capStrings(v, depth + 1)]));
}

function skeletonBlock(b: unknown): unknown {
  if (typeof b !== 'object' || b === null) return b;
  const block = b as Block;
  if (block.type === 'image' || block.type === 'document') return { type: block.type };
  if (block.type === 'tool_use') return { ...block, input: capStrings(block.input) };
  return b;
}

/**
 * An entry from the early part of a very long transcript, as light as it can be while every
 * turn can still be cut, counted and labelled: a slim entry (no tool output, no thinking) with
 * pasted images dropped and long strings in tool inputs (a written file's body) cut short.
 * What the owner typed and what Claude said are kept whole.
 */
export function skeletonEntry(e: RawEntry): RawEntry {
  const slim = slimEntry(e);
  const message = slim.message as { content?: unknown } | undefined;
  if (message === undefined || !Array.isArray(message.content)) return slim;
  return { ...slim, message: { ...message, content: message.content.map(skeletonBlock) } } as RawEntry;
}

type Lines = { entries: RawEntry[]; bad: number };

function lineEntries(text: string, light: (e: RawEntry) => RawEntry = slimEntry): Lines {
  const entries: RawEntry[] = [];
  let bad = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const parsed = parseLine(line);
    if (parsed === 'bad') bad += 1;
    else if (parsed !== 'skip') entries.push(parsed.linkOnly === true ? parsed : light(parsed));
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
 * Hand `each` the complete lines of `[from, to)` a chunk at a time, through a pooled, reused
 * buffer (fresh buffers per read were what kept the process RSS high after the entries were
 * released). Returns the text after the last newline: a partial last line, or ''.
 */
async function scanLines(handle: FileHandle, from: number, to: number, each: (text: string) => void): Promise<string> {
  const buf = pool.pop() ?? Buffer.allocUnsafe(CHUNK);
  try {
    let pos = from;
    let parts: Buffer[] = [];
    while (pos < to) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, to - pos), pos);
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
      each(complete.toString('utf8'));
    }
    return Buffer.concat(parts).toString('utf8');
  } finally {
    pool.push(buf);
  }
}

/** Offset of the first line that starts at or after `target`, or null when no line does. */
async function lineStartFrom(handle: FileHandle, target: number, size: number): Promise<number | null> {
  if (target <= 0) return 0;
  const buf = Buffer.allocUnsafe(CHUNK);
  // The byte before `target` decides whether `target` itself starts a line.
  for (let pos = target - 1; pos < size;) {
    const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, size - pos), pos);
    if (bytesRead === 0) return null;
    const nl = buf.subarray(0, bytesRead).indexOf(0x0a);
    if (nl !== -1) return pos + nl + 1 < size ? pos + nl + 1 : null;
    pos += bytesRead;
  }
  return null;
}

/** The early part of a big transcript: skeleton entries of `[0, cut)`, where `cut` starts a line. */
export type Head = { ino: number; cut: number; entries: RawEntry[]; unreadable: number; /** The bytes just before `cut`, to tell a rewritten file from a grown one. */ edge: string };

const EDGE_BYTES = 256;

async function edgeBefore(path: string, cut: number): Promise<string> {
  return (await readRange(path, Math.max(0, cut - EDGE_BYTES), cut)).toString('latin1');
}

export const HEAD_LRU = 4;
/** A kept head is read again once the part after it has grown to this many tails. */
const HEAD_STALE_TAILS = 4;
const heads = new Map<string, Head>();
let headReads = 0;

/** How many times a head has been read from disk (not served from memory); for tests. */
export const headReadCount = (): number => headReads;

export function forgetHeads(): void {
  heads.clear();
}

function keepHead(path: string, head: Head): Head {
  heads.delete(path);
  heads.set(path, head);
  const oldest = heads.keys().next();
  if (heads.size > HEAD_LRU && !oldest.done) heads.delete(oldest.value);
  return head;
}

async function readHead(path: string, size: number, ino: number, limits: BigLimits): Promise<Head | null> {
  const handle = await open(path, 'r');
  try {
    // No line starts in the last `tailBytes` when the last line alone is longer than that (a
    // pasted image). The skeleton then runs to the end of the last complete line instead, so
    // that line is never held whole.
    const lineStart = await lineStartFrom(handle, size - limits.tailBytes, size);
    const entries: RawEntry[] = [];
    let unreadable = 0;
    const rest = await scanLines(handle, 0, lineStart ?? size, (text) => {
      const got = lineEntries(text, skeletonEntry);
      for (const e of got.entries) entries.push(e);
      unreadable += got.bad;
    });
    const cut = lineStart ?? size - Buffer.byteLength(rest, 'utf8');
    if (cut <= 0) return null;
    headReads += 1;
    return keepHead(path, { ino, cut, entries, unreadable, edge: await edgeBefore(path, cut) });
  } finally {
    await handle.close();
  }
}

/** Reads of a head in progress, by path: a second caller waits for the first instead of walking the file again. */
const headsInFlight = new Map<string, Promise<Head | null>>();

/**
 * The skeleton of everything before the last `tailBytes` of a file above `bigBytes`, or null for
 * a file that is not big. Reading it walks the whole early part, so it is kept per path and
 * reused while the file is the same one and has only grown.
 */
export async function headOf(path: string, size: number, ino: number, limits: BigLimits = BIG_LIMITS): Promise<Head | null> {
  if (size <= limits.bigBytes) return null;
  const kept = heads.get(path);
  const usable = kept !== undefined && kept.ino === ino && kept.cut <= size && size - kept.cut <= HEAD_STALE_TAILS * limits.tailBytes;
  if (usable && (await edgeBefore(path, kept.cut)) === kept.edge) return keepHead(path, kept);
  const running = headsInFlight.get(path);
  if (running !== undefined) return running;
  const reading = readHead(path, size, ino, limits).finally(() => headsInFlight.delete(path));
  headsInFlight.set(path, reading);
  return reading;
}

/**
 * One-shot full read for sessions the index does not retain: every entry slim. A file above the
 * big-file limit gives its kept skeleton head followed by its tail, so each read after the first
 * touches only the tail. The caller owns the returned array.
 */
export async function readOnce(path: string, size?: number, limits: BigLimits = BIG_LIMITS): Promise<ReadResult> {
  let handle;
  try {
    handle = await open(path, 'r');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { entries: [], unreadable: 0, changed: false, missing: true };
    throw err;
  }
  try {
    const st = await handle.stat();
    const total = size ?? st.size;
    const head = await headOf(path, total, st.ino, limits);
    const entries: RawEntry[] = head === null ? [] : [...head.entries];
    let unreadable = head?.unreadable ?? 0;
    const take = (got: Lines): void => {
      for (const e of got.entries) entries.push(e);
      unreadable += got.bad;
    };
    const rest = await scanLines(handle, head?.cut ?? 0, total, (text) => take(lineEntries(text)));
    if (rest.trim() !== '' && completeJson(rest)) take(lineEntries(rest));
    return { entries, unreadable, changed: true, missing: false };
  } finally {
    await handle.close();
  }
}

/** A tail reader for huge files, the plain incremental reader otherwise. */
export function createReader(path: string, size: number, limits: BigLimits = BIG_LIMITS): Reader {
  return size > limits.bigBytes ? new TailReader(path, limits) : new TranscriptReader(path);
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

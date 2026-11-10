import { open, stat } from 'node:fs/promises';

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

export function parseLine(line: string): RawEntry | 'skip' | 'bad' {
  if (ignoredByPrefix(line)) return 'skip';
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return 'bad';
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'bad';
  const type = (value as { type?: unknown }).type;
  if (typeof type !== 'string') return 'bad';
  if (!KEPT_TYPES.has(type)) return 'skip';
  return value as RawEntry;
}

function isCompleteJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export type ReadResult = { entries: RawEntry[]; unreadable: number; changed: boolean };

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

/**
 * Incremental reader: remembers its byte offset, buffers a trailing partial line,
 * and starts over when the file shrinks. `read()` returns everything read so far.
 */
export class TranscriptReader {
  private offset = 0;
  private pending: Buffer = Buffer.alloc(0);
  private entries: RawEntry[] = [];
  private unreadable = 0;

  constructor(private readonly path: string) {}

  async read(): Promise<ReadResult> {
    const size = (await stat(this.path)).size;
    let changed = false;
    if (size < this.offset) {
      this.offset = 0;
      this.pending = Buffer.alloc(0);
      this.entries = [];
      this.unreadable = 0;
      changed = true;
    }
    if (size > this.offset) {
      const chunk = await this.readRange(this.offset, size);
      this.offset += chunk.length;
      if (this.ingest(chunk)) changed = true;
    }
    return { entries: this.entries, unreadable: this.unreadable, changed };
  }

  private async readRange(from: number, to: number): Promise<Buffer> {
    const handle = await open(this.path, 'r');
    try {
      const buf = Buffer.alloc(to - from);
      const { bytesRead } = await handle.read(buf, 0, buf.length, from);
      return buf.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  /** Returns true when entries or the unreadable count changed. */
  private ingest(chunk: Buffer): boolean {
    const data = Buffer.concat([this.pending, chunk]);
    const lastNewline = data.lastIndexOf(0x0a);
    const complete = data.subarray(0, lastNewline + 1).toString('utf8');
    let tail = data.subarray(lastNewline + 1);
    const lines = complete.split('\n');
    // A final line without its newline is accepted only when it already parses.
    if (tail.length > 0) {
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

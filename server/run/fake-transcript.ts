/**
 * The fake CLI's transcript file: `<claudeHome>/projects/<slug-of-cwd>/<sessionId>.jsonl`,
 * appended one line per entry as events happen, like the real CLI. Resume appends to the
 * existing file (parenting to the active chain's leaf). A fork copies the source's lines under the
 * new id, but only when its first entry is written: the real CLI leaves no file for a fork that
 * never had a turn.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { activeChain, metaOf } from '../claude/chain';
import { findTranscript, projectsDir } from '../claude/paths';
import { parseLine, type RawEntry } from '../claude/transcript';
import type { Entry, EntryContext, Link } from './fake-entries';

export const FAKE_ENTRYPOINT = 'sdk-ts';
export const FAKE_VERSION = '2.1.300';

export const slugOfCwd = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

export type OpenOptions = { claudeHome: string; cwd: string; sessionId: string; resume?: string; fork?: boolean };

function parseAll(text: string): RawEntry[] {
  return text.split('\n').flatMap((line) => {
    const parsed = line.trim() === '' ? 'skip' : parseLine(line);
    return typeof parsed === 'string' ? [] : [parsed];
  });
}

function rewriteSession(text: string, sessionId: string): string {
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((line) => {
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        return JSON.stringify(typeof obj.sessionId === 'string' ? { ...obj, sessionId } : obj);
      } catch {
        return line;
      }
    })
    .map((l) => `${l}\n`)
    .join('');
}

export class FakeTranscript {
  private closed = false;

  private constructor(
    readonly path: string,
    private readonly ctx: EntryContext,
    private leaf: string | null,
    /** A fork's copied lines, written with its first entry. */
    private unwritten: string | null = null,
  ) {}

  static async open(o: OpenOptions): Promise<FakeTranscript> {
    if (o.resume === undefined) {
      const dir = join(projectsDir(o), slugOfCwd(o.cwd));
      mkdirSync(dir, { recursive: true });
      return new FakeTranscript(join(dir, `${o.sessionId}.jsonl`), FakeTranscript.context(o.sessionId, o.cwd), null);
    }
    const source = await findTranscript(o, o.resume);
    if (source === null) throw new Error(`No conversation found with session ID: ${o.resume}`);
    const text = await readFile(source, 'utf8');
    const entries = parseAll(text);
    const cwd = metaOf(entries).cwd ?? o.cwd;
    const leaf = activeChain(entries).at(-1)?.uuid ?? null;
    if (o.fork !== true) return new FakeTranscript(source, FakeTranscript.context(o.resume, cwd), leaf);
    const path = join(dirname(source), `${o.sessionId}.jsonl`);
    return new FakeTranscript(path, FakeTranscript.context(o.sessionId, cwd), leaf, rewriteSession(text, o.sessionId));
  }

  private static context(sessionId: string, cwd: string): EntryContext {
    return { sessionId, cwd, entrypoint: FAKE_ENTRYPOINT, version: FAKE_VERSION };
  }

  get sessionId(): string {
    return this.ctx.sessionId;
  }

  /** Stop writing: the process is gone, later steps of a turn that was winding down write nothing. */
  close(): void {
    this.closed = true;
  }

  /** Append one chained entry; returns its uuid. */
  append(build: (ctx: EntryContext, link: Link) => Entry, uuid: string = randomUUID()): string {
    if (this.closed) return uuid;
    const entry = build(this.ctx, { uuid, parentUuid: this.leaf, at: Date.now() });
    if (this.unwritten !== null) {
      writeFileSync(this.path, this.unwritten);
      this.unwritten = null;
    }
    appendFileSync(this.path, `${JSON.stringify(entry)}\n`);
    this.leaf = uuid;
    return uuid;
  }
}

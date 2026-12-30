/**
 * One turn of the fake CLI: every step writes its transcript entry and emits the
 * matching driver event with the id the timeline would derive from that entry, so the
 * streamed items and a later read of the file agree item for item.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { TimelineItem } from '../../shared/schema';
import { capResult, toolSummary } from '../brief/timeline';
import type { CanvasToolDef, DriverEvent, DriverPermissionAsk, DriverPermissionReply } from './driver';
import { apiErrorEntry, interruptEntry, textEntry, toolResultEntry, toolUseEntry, type Entry } from './fake-entries';
import type { FakeTranscript } from './fake-transcript';

type ToolItem = Extract<TimelineItem, { type: 'tool' }>;
type OpenTool = { item: ToolItem; uuid: string; input: Entry };
type Streaming = { itemId: string; messageId: string; text: string; at: number };

export type TurnDeps = {
  emit(e: DriverEvent): void;
  transcript: FakeTranscript;
  station: string;
  signal: AbortSignal;
  stepMs: number;
  slowMs: number;
  tools: CanvasToolDef[];
  onPermission(ask: DriverPermissionAsk): Promise<DriverPermissionReply>;
};

export class FakeAbort extends Error {
  constructor() {
    super('interrupted');
    this.name = 'FakeAbort';
  }
}

/** Thrown by a script to make the fake process die (the events iterator throws). */
export class FakeCrash extends Error {
  constructor() {
    super('fake claude code process exited with code 1');
    this.name = 'FakeCrash';
  }
}

const THINK_STEP_TOKENS = 140;

const hex = (bytes: number): string => randomBytes(bytes).toString('hex');
export const newMessageId = (): string => `msg_${hex(12)}`;

/** Split text into about three chunks at spaces (each non-empty). */
export function chunksOf(text: string): string[] {
  const words = text.split(/(?<= )/);
  const size = Math.max(1, Math.ceil(words.length / 3));
  const out: string[] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(''));
  return out.filter((c) => c !== '');
}

export class FakeTurn {
  private streaming: Streaming | null = null;
  private readonly open = new Map<string, OpenTool>();

  constructor(private readonly d: TurnDeps, readonly prompt: string) {}

  get tools(): CanvasToolDef[] {
    return this.d.tools;
  }

  get slowMs(): number {
    return this.d.slowMs;
  }

  private items(items: TimelineItem[]): void {
    this.d.emit({ type: 'items', items });
  }

  sleep(ms: number): Promise<void> {
    const { signal } = this.d;
    if (signal.aborted) return Promise.reject(new FakeAbort());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = (): void => {
        clearTimeout(timer);
        reject(new FakeAbort());
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Think for `steps` gaps: a rising token estimate and nothing on the page, as extended thinking looks. */
  async think(steps: number, gapMs: number): Promise<void> {
    for (let i = 1; i <= steps; i += 1) {
      this.d.emit({ type: 'activity', activity: { thinking: true, outputTokens: i * THINK_STEP_TOKENS } });
      await this.sleep(gapMs);
    }
    this.d.emit({ type: 'activity', activity: { thinking: false, outputTokens: steps * THINK_STEP_TOKENS } });
  }

  say(text: string): Promise<void> {
    return this.stream(chunksOf(text), this.d.stepMs);
  }

  /** Stream chunks into one assistant text item; the entry is written when the block completes. */
  async stream(chunks: string[], gapMs: number): Promise<void> {
    const messageId = newMessageId();
    const s: Streaming = { itemId: `${messageId}:t0`, messageId, text: '', at: Date.now() };
    this.streaming = s;
    this.items([{ type: 'assistant_text', id: s.itemId, stationUuid: this.d.station, at: s.at, text: '', streaming: true }]);
    for (const [i, chunk] of chunks.entries()) {
      this.streaming = { ...s, text: (this.streaming?.text ?? '') + chunk };
      this.d.emit({ type: 'delta', itemId: s.itemId, text: chunk });
      if (i < chunks.length - 1) await this.sleep(gapMs);
    }
    this.finishText();
    await this.sleep(this.d.stepMs);
  }

  private finishText(): void {
    const s = this.streaming;
    this.streaming = null;
    if (s === null || s.text === '') return;
    this.d.transcript.append((c, l) => textEntry(c, l, s.messageId, s.text));
    this.items([{ type: 'assistant_text', id: s.itemId, stationUuid: this.d.station, at: s.at, text: s.text }]);
  }

  async callTool(name: string, input: Entry): Promise<string> {
    const toolUseId = `toolu_${hex(12)}`;
    const messageId = newMessageId();
    const uuid = this.d.transcript.append((c, l) => toolUseEntry(c, l, messageId, toolUseId, name, input));
    const item: ToolItem = {
      type: 'tool', id: toolUseId, stationUuid: this.d.station, at: Date.now(), name, summary: toolSummary(name, input), input, status: 'running',
    };
    this.open.set(toolUseId, { item, uuid, input });
    this.items([item]);
    await this.sleep(this.d.stepMs);
    return toolUseId;
  }

  finishTool(toolUseId: string, content: string, isError: boolean, input?: Entry): void {
    const open = this.open.get(toolUseId);
    if (open === undefined) return;
    this.open.delete(toolUseId);
    const name = open.item.name;
    this.d.transcript.append((c, l) =>
      toolResultEntry(c, l, { toolUseId, name, input: input ?? open.input, content, isError, sourceUuid: open.uuid }),
    );
    this.items([{ ...open.item, ...capResult(content), status: isError ? 'error' : 'ok' }]);
  }

  async askPermission(toolName: string, input: Entry, extra: { title?: string; description?: string } = {}): Promise<DriverPermissionReply> {
    const reply = await this.d.onPermission({
      id: randomUUID(), toolName, input, allowAlways: toolName !== 'AskUserQuestion', signal: this.d.signal, ...extra,
    });
    if (this.d.signal.aborted) throw new FakeAbort();
    return reply;
  }

  apiError(code: string): void {
    const messageId = newMessageId();
    const uuid = this.d.transcript.append((c, l) => apiErrorEntry(c, l, messageId, code));
    this.items([{ type: 'notice', id: `${uuid}:n`, stationUuid: this.d.station, at: Date.now(), level: 'error', text: `API Error: ${code}` }]);
  }

  fail(message: string): void {
    this.d.emit({ type: 'error', message });
  }

  /** Wind down after an interrupt: keep partial text, fail open tools, write the marker. */
  interrupted(): void {
    this.finishText();
    const failed = [...this.open.values()].map((o): TimelineItem => ({ ...o.item, status: 'error' }));
    this.open.clear();
    if (failed.length > 0) this.items(failed);
    const uuid = this.d.transcript.append((c, l) => interruptEntry(c, l));
    this.items([{ type: 'notice', id: `${uuid}:n`, stationUuid: this.d.station, at: Date.now(), level: 'info', text: 'Interrupted' }]);
  }
}

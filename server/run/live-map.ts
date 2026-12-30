/**
 * Maps the Agent SDK's message stream to driver events. Item ids follow the timeline
 * rules (server/brief/timeline.ts) so a streamed item and the same item read back from
 * the transcript share an id: user -> uuid, tool -> tool_use id, assistant text ->
 * `${message.id}:t${k}`, thinking -> `${message.id}:h${k}`, notice -> `${uuid}:n`.
 *
 * Stateful by necessity (stream block indexes, ordinals, the current station and the
 * queue of sent messages), but performs no I/O. Per-turn state (ordinals, open stream
 * blocks, unanswered tools) is dropped when the turn ends: message ids never span turns.
 */
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { TimelineItem } from '../../shared/schema';
import { displayText } from '../brief/ansi';
import { capResult, toolSummary } from '../brief/timeline';
import type { DriverEvent } from './driver';

type ToolItem = Extract<TimelineItem, { type: 'tool' }>;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;
const ERROR_MAX = 300;

/** Fields of a message read defensively: the SDK's union grows over time. */
function fields(msg: SDKMessage): Obj {
  return msg as unknown as Obj;
}

function blocksOf(message: unknown): Obj[] {
  if (!isObj(message)) return [];
  const content = message.content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isObj) : [];
}

function atOf(m: Obj): number {
  const t = typeof m.timestamp === 'string' ? Date.parse(m.timestamp) : Number.NaN;
  return Number.isNaN(t) ? Date.now() : t;
}

export function resultErrorMessage(m: Obj): string {
  const errors = Array.isArray(m.errors) ? m.errors.filter((e): e is string => typeof e === 'string' && e !== '') : [];
  const first = errors[0] ?? (m.subtype === 'success' && typeof m.result === 'string' && m.result !== '' ? m.result : null);
  if (first !== null) return displayText(first).slice(0, ERROR_MAX);
  return `The turn ended with an error (${String(m.subtype)}).`;
}

export class LiveMapper {
  private station: string | null = null;
  private queue: string[] = [];
  private inTurn = false;
  private ordinals = new Map<string, number>();
  private streamOrdinals = new Map<string, number>();
  private streamMsgId: string | null = null;
  private blockIds = new Map<number, string>();
  /** Streamed text items no complete assistant message has finalised yet, with their text so far. */
  private open = new Map<string, Extract<TimelineItem, { type: 'assistant_text' }>>();
  private tools = new Map<string, ToolItem>();
  /** Output tokens of this turn's finished messages, and of the one being written. */
  private finishedTokens = 0;
  private messageTokens = 0;

  setStation(uuid: string): void {
    this.station = uuid;
  }

  /** A message was sent; its turn starts later (possibly after queued ones). */
  queued(uuid: string): void {
    this.queue = [...this.queue, uuid];
  }

  map(msg: SDKMessage): DriverEvent[] {
    const m = fields(msg);
    switch (m.type) {
      case 'system': return this.system(m);
      case 'stream_event': return this.mainThread(m) ? [...this.begin(m), ...this.streamEvent(m)] : [];
      case 'assistant': return this.mainThread(m) ? [...this.begin(m), ...this.assistant(m)] : [];
      case 'user': return this.mainThread(m) ? this.user(m) : [];
      case 'result': return this.result(m);
      default: return [];
    }
  }

  private mainThread(m: Obj): boolean {
    return m.parent_tool_use_id === null || m.parent_tool_use_id === undefined;
  }

  private takeQueued(uuid: string): boolean {
    if (!this.queue.includes(uuid)) return false;
    this.queue = this.queue.filter((u) => u !== uuid);
    return true;
  }

  /**
   * Sent uuids this frame says the turn has consumed: every member of a batch
   * (`user_message_uuids`, in order) and the one it answers (`user_message_uuid`, the last).
   */
  private consumed(m: Obj): string[] {
    const batch = Array.isArray(m.user_message_uuids) ? m.user_message_uuids.filter((u): u is string => typeof u === 'string') : [];
    const hint = typeof m.user_message_uuid === 'string' ? [m.user_message_uuid] : [];
    return [...new Set([...batch, ...hint])].filter((u) => this.queue.includes(u));
  }

  /** Take `uuids` off the queue; the last one becomes the station. */
  private start(uuids: string[]): DriverEvent[] {
    const taken = uuids.filter((u) => this.takeQueued(u));
    const last = taken.at(-1);
    if (last !== undefined) this.station = last;
    return taken.map((uuid): DriverEvent => ({ type: 'turn_started', uuid }));
  }

  private begin(m: Obj): DriverEvent[] {
    // Mid-turn, a frame naming queued uuids means they were folded into this turn.
    if (this.inTurn) return this.start(this.consumed(m));
    this.inTurn = true;
    const named = this.consumed(m);
    const picked = named.length > 0 ? named : this.queue.slice(0, 1);
    return [...this.start(picked), { type: 'state', state: 'running' }];
  }

  private end(): DriverEvent[] {
    const unfinished = this.closeOpen();
    this.inTurn = false;
    this.streamMsgId = null;
    this.blockIds = new Map();
    this.ordinals = new Map();
    this.streamOrdinals = new Map();
    this.tools = new Map();
    this.finishedTokens = 0;
    this.messageTokens = 0;
    return [...unfinished, { type: 'state', state: 'idle' }];
  }

  /** Streamed items that no assistant message finalised (interrupted or retried): stop their caret. */
  private closeOpen(): DriverEvent[] {
    const items = [...this.open.values()].map(({ streaming: _s, ...item }) => item);
    this.open = new Map();
    return items.length === 0 ? [] : [{ type: 'items', items }];
  }

  private system(m: Obj): DriverEvent[] {
    if (m.subtype === 'init' && typeof m.session_id === 'string') {
      return [{ type: 'init', sessionId: m.session_id, ...(typeof m.model === 'string' && { model: m.model }) }];
    }
    if (m.subtype === 'local_command_output') return this.localOutput(m);
    if (m.subtype === 'thinking_tokens') return this.thinkingTokens(m);
    if (m.subtype !== 'session_state_changed') return [];
    if (m.state === 'running') return this.begin(m);
    if (m.state !== 'idle') return [];
    // Authoritative turn-over: anything still queued was folded into the turn that just ended.
    const folded = this.queue.map((uuid): DriverEvent => ({ type: 'turn_started', uuid }));
    this.queue = [];
    return [...folded, ...this.end()];
  }

  private activity(thinking: boolean): DriverEvent {
    return { type: 'activity', activity: { thinking, outputTokens: this.finishedTokens + this.messageTokens } };
  }

  /** A running estimate while Claude thinks; the message's own usage replaces it when it arrives. */
  private thinkingTokens(m: Obj): DriverEvent[] {
    if (!this.inTurn || typeof m.estimated_tokens_delta !== 'number') return [];
    this.messageTokens += Math.max(0, m.estimated_tokens_delta);
    return [this.activity(true)];
  }

  /** `message_delta` carries the message's output tokens so far, thinking included. */
  private messageDelta(event: Obj): DriverEvent[] {
    const tokens = isObj(event.usage) ? event.usage.output_tokens : undefined;
    if (typeof tokens !== 'number') return [];
    this.messageTokens = tokens;
    return [this.activity(false)];
  }

  /** `/cost` and other local commands: an info notice, as the transcript's echo renders. */
  private localOutput(m: Obj): DriverEvent[] {
    const text = typeof m.content === 'string' ? displayText(m.content).trim() : '';
    if (text === '' || typeof m.uuid !== 'string') return [];
    // Output is a frame of the turn (a local command sends no other): start it first.
    const started = this.begin(m);
    const notice: TimelineItem = { type: 'notice', id: `${m.uuid}:n`, stationUuid: this.station ?? '', at: atOf(m), level: 'info', text: capResult(text).result };
    return [...started, { type: 'items', items: [notice] }];
  }

  /** A result always ends a turn, even one that sent no other frame (a local command). */
  private result(m: Obj): DriverEvent[] {
    const failed = m.subtype !== 'success' || m.is_error === true;
    const started = this.inTurn ? [] : this.begin(m);
    return [...started, ...(failed ? [{ type: 'error', message: resultErrorMessage(m) } as const] : []), ...this.end()];
  }

  private nextOrdinal(map: Map<string, number>, key: string): number {
    const k = map.get(key) ?? 0;
    map.set(key, k + 1);
    return k;
  }

  private streamEvent(m: Obj): DriverEvent[] {
    const event = isObj(m.event) ? m.event : {};
    if (event.type === 'message_start' && isObj(event.message) && typeof event.message.id === 'string') {
      const unfinished = this.closeOpen();
      this.finishedTokens += this.messageTokens;
      this.messageTokens = 0;
      this.streamMsgId = event.message.id;
      this.blockIds = new Map();
      return unfinished;
    }
    if (event.type === 'content_block_start' && typeof event.index === 'number') return this.blockStart(event, atOf(m));
    if (event.type === 'message_delta') return this.messageDelta(event);
    if (event.type === 'content_block_delta' && typeof event.index === 'number' && isObj(event.delta)) {
      const id = this.blockIds.get(event.index);
      const d = event.delta;
      if (id === undefined || d.type !== 'text_delta' || typeof d.text !== 'string' || d.text === '') return [];
      const text = displayText(d.text);
      const open = this.open.get(id);
      if (open !== undefined) this.open.set(id, { ...open, text: open.text + text });
      return [{ type: 'delta', itemId: id, text }];
    }
    return [];
  }

  private blockStart(event: Obj, at: number): DriverEvent[] {
    const block = isObj(event.content_block) ? event.content_block : {};
    const msgId = this.streamMsgId;
    if (block.type === 'thinking' || block.type === 'redacted_thinking') return [this.activity(true)];
    if (block.type === 'tool_use') return [this.activity(false)];
    if (block.type !== 'text' || msgId === null) return [];
    const id = `${msgId}:t${this.nextOrdinal(this.streamOrdinals, msgId)}`;
    this.blockIds.set(event.index as number, id);
    const item = { type: 'assistant_text', id, stationUuid: this.station ?? '', at, text: '', streaming: true } as const;
    this.open.set(id, item);
    return [{ type: 'items', items: [item] }];
  }

  /**
   * An API error (`error` set) is an error notice keyed like the transcript's `${uuid}:n`.
   * Other synthetic messages (the /context and /usage reports) are ordinary assistant text,
   * as the transcript renders them.
   */
  private assistant(m: Obj): DriverEvent[] {
    const message = isObj(m.message) ? m.message : {};
    const station = this.station ?? '';
    const at = atOf(m);
    if (m.error !== undefined && m.error !== null) {
      const text = blocksOf(message).filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n');
      const id = `${typeof m.uuid === 'string' ? m.uuid : 'error'}:n`;
      const notice: TimelineItem = { type: 'notice', id, stationUuid: station, at, level: 'error', text: capResult(text || String(m.error)).result };
      return [{ type: 'items', items: [notice] }];
    }
    const msgId = typeof message.id === 'string' ? message.id : String(m.uuid ?? 'unknown');
    const items = blocksOf(message).flatMap((b) => this.blockItem(b, msgId, station, at));
    for (const i of items) this.open.delete(i.id);
    return items.length === 0 ? [] : [{ type: 'items', items }];
  }

  private blockItem(b: Obj, msgId: string, station: string, at: number): TimelineItem[] {
    if (b.type === 'text' && typeof b.text === 'string') {
      return [{ type: 'assistant_text', id: `${msgId}:t${this.nextOrdinal(this.ordinals, `${msgId}:t`)}`, stationUuid: station, at, text: displayText(b.text) }];
    }
    if (b.type === 'thinking' && typeof b.thinking === 'string') {
      return [{ type: 'thinking', id: `${msgId}:h${this.nextOrdinal(this.ordinals, `${msgId}:h`)}`, stationUuid: station, at, text: displayText(b.thinking) }];
    }
    if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
      const item: ToolItem = { type: 'tool', id: b.id, stationUuid: station, at, name: b.name, summary: toolSummary(b.name, b.input), input: b.input, status: 'running' };
      this.tools.set(b.id, item);
      return [item];
    }
    return [];
  }

  private user(m: Obj): DriverEvent[] {
    const blocks = blocksOf(m.message);
    const results = blocks.filter((b) => b.type === 'tool_result' && typeof b.tool_use_id === 'string');
    if (results.length === 0) {
      // A replayed message of ours: its turn has started.
      return typeof m.uuid === 'string' && this.queue.includes(m.uuid) ? this.beginWith(m.uuid) : [];
    }
    const items = results.flatMap((r): TimelineItem[] => {
      const item = this.tools.get(r.tool_use_id as string);
      if (item === undefined) return [];
      // Answered: the mapper no longer needs it (its input can be large).
      this.tools.delete(item.id);
      return [{ ...item, ...capResult(r.content), status: r.is_error === true ? 'error' : 'ok' }];
    });
    return [...this.begin(m), ...(items.length === 0 ? [] : [{ type: 'items', items } as const])];
  }

  private beginWith(uuid: string): DriverEvent[] {
    if (!this.inTurn) return this.begin({ user_message_uuid: uuid });
    return this.start([uuid]);
  }
}

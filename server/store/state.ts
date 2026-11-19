import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { z } from 'zod';
import { SummarySchema, type Summary } from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import { readJson, writeJsonAtomic } from './files';

const SeenSchema = z.object({ at: z.number(), stationUuid: z.string() });
const SettingsSchema = z.object({ autoSummary: z.boolean().default(true), builds: z.boolean().default(true) });
const StateSchema = z.object({
  seen: z.record(z.string(), SeenSchema).default({}),
  atriumSessions: z.array(z.string()).default([]),
  pins: z.array(z.string()).default([]),
  archived: z.array(z.string()).default([]),
  settings: SettingsSchema.default({ autoSummary: true, builds: true }),
});

export type SeenMark = z.infer<typeof SeenSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
type StateData = z.infer<typeof StateSchema>;

/** Emitted as `'changed'` after every persisted mutation; `id` is '' for settings. */
export type StateChange = { kind: 'seen' | 'atrium' | 'pin' | 'archive' | 'summary' | 'settings'; id: string };

const EMPTY: StateData = { seen: {}, atriumSessions: [], pins: [], archived: [], settings: { autoSummary: true, builds: true } };

function toggled(list: readonly string[], id: string, on: boolean): string[] {
  const rest = list.filter((x) => x !== id);
  return on ? [...rest, id] : rest;
}

/** Atrium's own small state: seen marks, pins, archive, Atrium-run ids, settings, summaries. */
export class AtriumState extends EventEmitter {
  private data: StateData = EMPTY;
  private readonly summaries = new Map<string, Summary | null>();

  constructor(private readonly atriumHome: string) {
    super();
  }

  private get statePath(): string {
    return join(this.atriumHome, 'state.json');
  }

  private summaryPath(id: string): string {
    if (!SESSION_ID_RE.test(id)) throw new Error(`invalid session id "${id}"`);
    return join(this.atriumHome, 'sessions', id, 'summary.json');
  }

  async load(): Promise<void> {
    this.data = await readJson(this.statePath, StateSchema, EMPTY);
  }

  private async update(next: StateData, change: StateChange): Promise<void> {
    this.data = next;
    await writeJsonAtomic(this.statePath, next);
    this.emit('changed', change);
  }

  get settings(): Settings {
    return this.data.settings;
  }

  async setSettings(patch: Partial<Settings>): Promise<Settings> {
    await this.update({ ...this.data, settings: { ...this.data.settings, ...patch } }, { kind: 'settings', id: '' });
    return this.data.settings;
  }

  seenOf(id: string): SeenMark | null {
    return this.data.seen[id] ?? null;
  }

  /** `null` clears the mark (mark unseen). Returns the new mark. */
  async markSeen(id: string, stationUuid: string | null, at: number = Date.now()): Promise<SeenMark | null> {
    const { [id]: _dropped, ...rest } = this.data.seen;
    const mark = stationUuid === null ? null : { at, stationUuid };
    const seen = mark === null ? rest : { ...rest, [id]: mark };
    await this.update({ ...this.data, seen }, { kind: 'seen', id });
    return mark;
  }

  isAtriumSession(id: string): boolean {
    return this.data.atriumSessions.includes(id);
  }

  async addAtriumSession(id: string): Promise<boolean> {
    if (!this.isAtriumSession(id)) {
      const atriumSessions = [...this.data.atriumSessions, id];
      await this.update({ ...this.data, atriumSessions }, { kind: 'atrium', id });
    }
    return true;
  }

  isPinned(id: string): boolean {
    return this.data.pins.includes(id);
  }

  async setPinned(id: string, pinned: boolean): Promise<boolean> {
    await this.update({ ...this.data, pins: toggled(this.data.pins, id, pinned) }, { kind: 'pin', id });
    return pinned;
  }

  isArchived(id: string): boolean {
    return this.data.archived.includes(id);
  }

  async setArchived(id: string, archived: boolean): Promise<boolean> {
    await this.update({ ...this.data, archived: toggled(this.data.archived, id, archived) }, { kind: 'archive', id });
    return archived;
  }

  /** The stored summary, or null. Cached after the first read. */
  async summaryOf(id: string): Promise<Summary | null> {
    if (!SESSION_ID_RE.test(id)) return null;
    const cached = this.summaries.get(id);
    if (cached !== undefined) return cached;
    const read = await readJson<Summary | null>(this.summaryPath(id), SummarySchema.nullable(), null);
    this.summaries.set(id, read);
    return read;
  }

  async saveSummary(id: string, summary: Summary): Promise<Summary> {
    const parsed = SummarySchema.parse(summary);
    await writeJsonAtomic(this.summaryPath(id), parsed);
    this.summaries.set(id, parsed);
    this.emit('changed', { kind: 'summary', id } satisfies StateChange);
    return parsed;
  }
}

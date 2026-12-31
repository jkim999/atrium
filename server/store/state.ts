import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { z } from 'zod';
import { PlaceSchema, SummarySchema, type Place, type Summary } from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import { readJson, writeJsonAtomic } from './files';

const SeenSchema = z.object({ at: z.number(), stationUuid: z.string() });
/** Where the owner put a session. It speaks of one turn: the next prompt undoes it. */
const PlacementSchema = z.object({
  stationUuid: z.string(),
  /** The group, and when it was chosen: work that lands later undoes it. */
  group: z.object({ place: PlaceSchema, at: z.number() }).optional(),
  sortAt: z.number().optional(),
});
const SettingsSchema = z.object({ autoSummary: z.boolean().default(true), builds: z.boolean().default(true) });
/** The name this key had while Simul was called Atrium. */
const fromOldNames = (raw: unknown): unknown => {
  if (typeof raw !== 'object' || raw === null || !('atriumSessions' in raw)) return raw;
  const { atriumSessions, ...rest } = raw;
  return { simulSessions: atriumSessions, ...rest };
};

const StateSchema = z.preprocess(fromOldNames, z.object({
  /** When Simul first kept watch on this home; turns that ended before it are not news (spec §6.3). */
  since: z.number().optional(),
  seen: z.record(z.string(), SeenSchema).default({}),
  /** Sessions the owner marked unseen, until they are next marked seen. */
  unseen: z.array(z.string()).default([]),
  simulSessions: z.array(z.string()).default([]),
  pins: z.array(z.string()).default([]),
  archived: z.array(z.string()).default([]),
  /** When sessions began to stay on the list until moved to Quiet; what had ended by then starts out Quiet. */
  keepSince: z.number().optional(),
  /** Sessions that have been on the list since, however old their last turn is. */
  kept: z.array(z.string()).default([]),
  placements: z.record(z.string(), PlacementSchema).default({}),
  settings: SettingsSchema.default({ autoSummary: true, builds: true }),
}));

export type SeenMark = z.infer<typeof SeenSchema>;
export type Placement = z.infer<typeof PlacementSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
type StateData = z.infer<typeof StateSchema>;

/** Emitted as `'changed'` after every persisted mutation; `id` is '' for settings. */
export type StateChange = { kind: 'seen' | 'simul' | 'pin' | 'archive' | 'place' | 'summary' | 'settings'; id: string };

const EMPTY: StateData = { seen: {}, unseen: [], simulSessions: [], pins: [], archived: [], kept: [], placements: {}, settings: { autoSummary: true, builds: true } };

function toggled(list: readonly string[], id: string, on: boolean): string[] {
  const rest = list.filter((x) => x !== id);
  return on ? [...rest, id] : rest;
}

/** Simul's own small state: seen marks, pins, archive, Simul-run ids, settings, summaries. */
export class SimulState extends EventEmitter {
  private data: StateData = EMPTY;
  private readonly summaries = new Map<string, Summary | null>();

  constructor(private readonly simulHome: string) {
    super();
  }

  private get statePath(): string {
    return join(this.simulHome, 'state.json');
  }

  private summaryPath(id: string): string {
    if (!SESSION_ID_RE.test(id)) throw new Error(`invalid session id "${id}"`);
    return join(this.simulHome, 'sessions', id, 'summary.json');
  }

  async load(): Promise<void> {
    const read = await readJson(this.statePath, StateSchema, EMPTY);
    this.data = read;
    // First run, or a state file from before the watch start was kept: watching starts now.
    if (read.since === undefined || read.keepSince === undefined) {
      const now = Date.now();
      this.data = { ...read, since: read.since ?? now, keepSince: read.keepSince ?? now };
      await writeJsonAtomic(this.statePath, this.data);
    }
  }

  /** When Simul began keeping watch on this home. */
  get watchingSince(): number {
    return this.data.since ?? 0;
  }

  /** A session whose last turn ended after this stays on the list until the owner moves it to Quiet. */
  get keepingSince(): number {
    return this.data.keepSince ?? 0;
  }

  isKept(id: string): boolean {
    return this.data.kept.includes(id);
  }

  /** Remember that a session is on the list. Says nothing about it changes, so nothing is emitted. */
  async keep(id: string): Promise<void> {
    if (this.isKept(id)) return;
    this.data = { ...this.data, kept: [...this.data.kept, id] };
    await writeJsonAtomic(this.statePath, this.data);
  }

  placementOf(id: string): Placement | null {
    return this.data.placements[id] ?? null;
  }

  /** Put a session in a group, or at a place in its group. A part left out keeps what was chosen on the same turn. */
  async setPlacement(id: string, stationUuid: string, patch: { place?: Place; sortAt?: number }, at: number = Date.now()): Promise<void> {
    const before = this.placementOf(id);
    const base = before?.stationUuid === stationUuid ? before : { stationUuid };
    const next: Placement = {
      ...base,
      ...(patch.place !== undefined && { group: { place: patch.place, at } }),
      ...(patch.sortAt !== undefined && { sortAt: patch.sortAt }),
    };
    await this.update({ ...this.data, placements: { ...this.data.placements, [id]: next } }, { kind: 'place', id });
  }

  /** Let go of the group the owner chose; its place within a group stays. */
  async clearPlace(id: string): Promise<void> {
    const before = this.placementOf(id);
    if (before?.group === undefined) return;
    const { group: _dropped, ...rest } = before;
    await this.update({ ...this.data, placements: { ...this.data.placements, [id]: rest } }, { kind: 'place', id });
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

  /** `null` clears the mark and remembers the session as marked unseen. Returns the new mark. */
  async markSeen(id: string, stationUuid: string | null, at: number = Date.now()): Promise<SeenMark | null> {
    const { [id]: _dropped, ...rest } = this.data.seen;
    const mark = stationUuid === null ? null : { at, stationUuid };
    const seen = mark === null ? rest : { ...rest, [id]: mark };
    const unseen = toggled(this.data.unseen, id, mark === null);
    await this.update({ ...this.data, seen, unseen }, { kind: 'seen', id });
    return mark;
  }

  /** The owner marked it unseen and has not looked since. */
  isMarkedUnseen(id: string): boolean {
    return this.data.unseen.includes(id);
  }

  isSimulSession(id: string): boolean {
    return this.data.simulSessions.includes(id);
  }

  async addSimulSession(id: string): Promise<boolean> {
    if (!this.isSimulSession(id)) {
      const simulSessions = [...this.data.simulSessions, id];
      await this.update({ ...this.data, simulSessions }, { kind: 'simul', id });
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

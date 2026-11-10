import { randomInt } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { z } from 'zod';
import { diffSpec } from '../../shared/canvas-diff';
import {
  VisualSchema, specSchemaFor,
  type DiagramSpec, type Positions, type Visual, type VisualKind, type VisualSpec,
} from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import { readJson, writeJsonAtomic } from '../store/files';

export const MAX_VISUALS = 40;

export type Unreadable = { id: string; raw: string };
export type Conflict = { conflict: Visual };
/** Emitted as `'changed'` after every persisted change to a visual. */
export type VisualChange = { sessionId: string; visual: Visual };
/** Emitted as `'removed'` after the owner deletes a visual. */
export type VisualRemoval = { sessionId: string; id: string };

type SessionData = { visuals: Visual[]; unreadable: Unreadable[] };

/** Thrown for a request the store refuses; the message is written for the model or the owner to read. */
export class CanvasError extends Error {
  constructor(readonly code: 'limit' | 'no_such_visual' | 'bad_spec', message: string) {
    super(message);
    this.name = 'CanvasError';
  }
}

const ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

function newId(taken: ReadonlySet<string>): string {
  for (;;) {
    let id = 'v_';
    for (let i = 0; i < 6; i += 1) id += ID_CHARS[randomInt(ID_CHARS.length)];
    if (!taken.has(id)) return id;
  }
}

/** Keep only positions of nodes that still exist (diagrams only). */
function prunePositions(kind: VisualKind, spec: VisualSpec, positions: Positions | undefined): Positions | undefined {
  if (positions === undefined || kind !== 'diagram') return undefined;
  const ids = new Set((spec as DiagramSpec).nodes.map((n) => n.id));
  const kept = Object.fromEntries(Object.entries(positions).filter(([id]) => ids.has(id)));
  return Object.keys(kept).length > 0 ? kept : undefined;
}

function withPositions(v: Visual, positions: Positions | undefined): Visual {
  const { positions: _drop, ...rest } = v;
  return (positions === undefined ? rest : { ...rest, positions }) as Visual;
}

/**
 * Structural equality that ignores key order: objects are compared by their sorted keys, arrays in
 * order, and a key holding `undefined` equals an absent key. A spec re-parsed by the client can
 * carry the same content with keys in another order, and that must not count as an edit.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const [ra, rb] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = (r: Record<string, unknown>): string[] => Object.keys(r).filter((k) => r[k] !== undefined).sort();
  const [ka, kb] = [keys(ra), keys(rb)];
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameValue(ra[k], rb[k]));
}

const sameSpec = (a: VisualSpec, b: VisualSpec): boolean => sameValue(a, b);

/** True when the owner has edits Claude has not been told about. */
export function hasUnsentEdits(v: Visual): boolean {
  return v.origin === 'owner' && diffSpec(v.kind, v.agentSpec, v.spec).length > 0;
}

/** Typed visuals per session, persisted to `<atriumHome>/sessions/<id>/visuals.json`. */
export class CanvasStore extends EventEmitter {
  private readonly cache = new Map<string, SessionData>();
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly atriumHome: string) {
    super();
  }

  private pathFor(sessionId: string): string {
    if (!SESSION_ID_RE.test(sessionId)) throw new Error(`invalid session id "${sessionId}"`);
    return join(this.atriumHome, 'sessions', sessionId, 'visuals.json');
  }

  /** Run `fn` after every earlier operation on this session has finished. */
  private enqueue<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(sessionId) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    this.queues.set(sessionId, tail);
    void tail.then(() => {
      if (this.queues.get(sessionId) === tail) this.queues.delete(sessionId);
    });
    return run;
  }

  private async load(sessionId: string): Promise<SessionData> {
    const cached = this.cache.get(sessionId);
    if (cached) return cached;
    const raw = await readJson(this.pathFor(sessionId), z.array(z.unknown()), []);
    const visuals: Visual[] = [];
    const unreadable: Unreadable[] = [];
    for (const item of raw) {
      const parsed = VisualSchema.safeParse(item);
      if (parsed.success) visuals.push(parsed.data);
      else {
        const id = (item as { id?: unknown } | null)?.id;
        unreadable.push({ id: typeof id === 'string' ? id : '', raw: JSON.stringify(item) });
      }
    }
    const data = { visuals, unreadable };
    this.cache.set(sessionId, data);
    return data;
  }

  /** Persist `next`, then make it current. Unreadable entries are written back untouched. */
  private async commit(sessionId: string, next: Visual[]): Promise<void> {
    const data = await this.load(sessionId);
    const file = [...next, ...data.unreadable.map((u) => JSON.parse(u.raw) as unknown)];
    await writeJsonAtomic(this.pathFor(sessionId), file);
    this.cache.set(sessionId, { visuals: next, unreadable: data.unreadable });
  }

  private async replace(sessionId: string, updated: Visual): Promise<Visual> {
    const { visuals } = await this.load(sessionId);
    await this.commit(sessionId, visuals.map((v) => (v.id === updated.id ? updated : v)));
    this.emit('changed', { sessionId, visual: updated } satisfies VisualChange);
    return updated;
  }

  private async require(sessionId: string, id: string): Promise<Visual> {
    const found = (await this.load(sessionId)).visuals.find((v) => v.id === id);
    if (!found) throw new CanvasError('no_such_visual', `There is no visual with id "${id}" on this canvas.`);
    return found;
  }

  async list(sessionId: string): Promise<Visual[]> {
    return this.enqueue(sessionId, async () => (await this.load(sessionId)).visuals);
  }

  /** Visuals plus the entries that failed validation, as `{ id, raw }`. */
  async listAll(sessionId: string): Promise<{ visuals: Visual[]; unreadable: Unreadable[] }> {
    return this.enqueue(sessionId, async () => {
      const { visuals, unreadable } = await this.load(sessionId);
      return { visuals, unreadable };
    });
  }

  async get(sessionId: string, id: string): Promise<Visual | undefined> {
    return this.enqueue(sessionId, async () => (await this.load(sessionId)).visuals.find((v) => v.id === id));
  }

  /**
   * Give a fork the visuals of the session it branched from, ids kept, so what its copied
   * conversation refers to is still on its canvas. Does nothing when the fork already has any.
   */
  async copyTo(fromId: string, toId: string): Promise<void> {
    const source = await this.list(fromId);
    if (source.length === 0) return;
    await this.enqueue(toId, async () => {
      if ((await this.load(toId)).visuals.length === 0) await this.commit(toId, source);
    });
  }

  /** `spec` must already be validated for `kind`. Throws `CanvasError('limit')` at 40 visuals. */
  createFromAgent(sessionId: string, kind: VisualKind, title: string, spec: VisualSpec): Promise<Visual> {
    return this.enqueue(sessionId, async () => {
      const { visuals } = await this.load(sessionId);
      if (visuals.length >= MAX_VISUALS) {
        throw new CanvasError(
          'limit',
          `This canvas already holds ${MAX_VISUALS} visuals, the most it can have. Update an existing visual with update_visual instead of drawing a new one, or ask the user to remove some.`,
        );
      }
      const now = Date.now();
      const visual = VisualSchema.parse({
        id: newId(new Set(visuals.map((v) => v.id))),
        sessionId, kind, title, spec, agentSpec: spec,
        revision: 1, origin: 'agent', createdAt: now, updatedAt: now,
      });
      await this.commit(sessionId, [...visuals, visual]);
      this.emit('changed', { sessionId, visual } satisfies VisualChange);
      return visual;
    });
  }

  /**
   * Replace the whole spec. Refused with `{ conflict }` (the owner's current version) when the owner
   * edited since `baseRevision`, or, with no `baseRevision`, when owner edits Claude has not seen exist.
   */
  updateFromAgent(
    sessionId: string, id: string, spec: VisualSpec, title?: string, baseRevision?: number,
  ): Promise<Visual | Conflict> {
    return this.enqueue(sessionId, async () => {
      const v = await this.require(sessionId, id);
      const stale = baseRevision === undefined ? hasUnsentEdits(v) : v.origin === 'owner' && v.revision > baseRevision;
      if (stale) return { conflict: v };
      const next = withPositions(
        { ...v, spec, agentSpec: spec, previous: v.spec, title: title ?? v.title, revision: v.revision + 1, origin: 'agent', updatedAt: Date.now() } as Visual,
        prunePositions(v.kind, spec, v.positions),
      );
      return this.replace(sessionId, next);
    });
  }

  /**
   * An owner edit. `positions` omitted keeps the stored ones. Conflicts only when the agent has written
   * a revision newer than `baseRevision`; the owner's own edits are last-write-wins.
   * `markSent` also records the result as what Claude knows (used for `choose`).
   */
  updateFromOwner(
    sessionId: string, id: string, spec: VisualSpec, positions: Positions | undefined, baseRevision: number,
    opts: { markSent?: boolean } = {},
  ): Promise<Visual | Conflict> {
    return this.enqueue(sessionId, async () => {
      const v = await this.require(sessionId, id);
      if (positions !== undefined && !opts.markSent && sameSpec(v.spec, spec)) {
        // Dragging a node is not an edit: no new revision, origin and change marks stay.
        return this.replace(sessionId, withPositions({ ...v, updatedAt: Date.now() }, prunePositions(v.kind, spec, positions)));
      }
      if (v.origin === 'agent' && v.revision > baseRevision) return { conflict: v };
      const next = withPositions(
        {
          ...v, spec, previous: v.spec, revision: v.revision + 1, origin: 'owner', updatedAt: Date.now(),
          ...(opts.markSent ? { agentSpec: spec } : {}),
        } as Visual,
        prunePositions(v.kind, spec, positions ?? v.positions),
      );
      return this.replace(sessionId, next);
    });
  }

  /**
   * Record what Claude has been told: `sentSpec` (the spec the message described; default the
   * current one). An owner edit that landed while the message was being sent stays unsent.
   * Does not bump the revision.
   */
  markSent(sessionId: string, id: string, sentSpec?: VisualSpec): Promise<Visual> {
    return this.enqueue(sessionId, async () => {
      const v = await this.require(sessionId, id);
      return this.replace(sessionId, { ...v, agentSpec: sentSpec ?? v.spec } as Visual);
    });
  }

  /** Undo `written` (restore `original`) unless something newer was written since. */
  revert(sessionId: string, written: Visual, original: Visual): Promise<Visual> {
    return this.enqueue(sessionId, async () => {
      const v = await this.require(sessionId, written.id);
      return v.revision === written.revision ? this.replace(sessionId, original) : v;
    });
  }

  /** Delete a visual; resolves with the visuals that remain. No-op event: `'removed'`. */
  remove(sessionId: string, id: string): Promise<Visual[]> {
    return this.enqueue(sessionId, async () => {
      await this.require(sessionId, id);
      const rest = (await this.load(sessionId)).visuals.filter((v) => v.id !== id);
      await this.commit(sessionId, rest);
      this.emit('removed', { sessionId, id } satisfies VisualRemoval);
      return rest;
    });
  }

  /** Validate `spec` for a stored kind. */
  static parseSpec(kind: VisualKind, spec: unknown): z.ZodSafeParseResult<VisualSpec> {
    return specSchemaFor(kind).safeParse(spec) as z.ZodSafeParseResult<VisualSpec>;
  }
}

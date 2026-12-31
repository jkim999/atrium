import type { Hono } from 'hono';
import { z } from 'zod';
import {
  PatchSessionBodySchema,
  PatchSettingsBodySchema,
  SeenBodySchema,
  type SessionDetail,
  type TimelineItem,
} from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import { maybeAutoSummarize } from '../brief/summarizer';
import { entriesToTimeline } from '../brief/timeline';
import { assertRealSdkAllowed } from '../run/real-sdk-guard';
import type { AppDeps, CanvasLike, RenameFn } from './deps';
import { HttpError, ok, parseBody } from './envelope';

export const TIMELINE_DEFAULT_LIMIT = 200;
export const TIMELINE_MAX_LIMIT = 500;

const IncludeSchema = z.array(z.enum(['programmatic', 'archived']));
const LimitSchema = z.coerce.number().int().min(1).max(TIMELINE_MAX_LIMIT);

export const defaultRename: RenameFn = async (id, title) => {
  assertRealSdkAllowed('rename a session');
  const sdk = await import('@anthropic-ai/claude-agent-sdk');
  await sdk.renameSession(id, title);
};

function sessionIdParam(raw: string): string {
  if (!SESSION_ID_RE.test(raw)) throw new HttpError(400, 'bad_id', 'Session id is not valid.');
  return raw;
}

function notFound(): HttpError {
  return new HttpError(404, 'not_found', 'Session not found.');
}

/** Items of one page, oldest first. `before` is an item id (exclusive). */
export function pageTimeline(items: TimelineItem[], before: string | undefined, limit: number): TimelineItem[] {
  if (before === undefined) return items.slice(-limit);
  const at = items.findIndex((i) => i.id === before);
  if (at < 0) throw new HttpError(400, 'bad_cursor', 'Unknown timeline cursor.');
  return items.slice(Math.max(0, at - limit), at);
}

export function registerSessionRoutes(app: Hono, deps: AppDeps): void {
  const { index, state } = deps;
  const rename = deps.rename ?? defaultRename;

  app.get('/api/sessions', (c) => {
    const include = IncludeSchema.parse((c.req.query('include') ?? '').split(',').filter((s) => s !== ''));
    return ok(c, index.list({ programmatic: include.includes('programmatic'), archived: include.includes('archived') }));
  });

  app.get('/api/dirs/recent', (c) => ok(c, index.recentDirs()));

  app.get('/api/sessions/:id', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    const found = await index.detail(id);
    if (found === null) throw notFound();
    // No brief watch here: the WebSocket subscription owns it, so a read never pins a transcript.
    const canvas = await canvasOf(deps, id);
    if (deps.summarizer) maybeAutoSummarize(deps.summarizer, state, found.entry, found.brief);
    const detail: SessionDetail = {
      entry: found.entry,
      brief: found.brief,
      visuals: canvas.visuals,
      unreadableVisuals: canvas.unreadable,
      pendingPermissions: deps.hub?.pendingPermissions(id) ?? [],
    };
    return ok(c, detail);
  });

  // Station details for the Network's hover tips: a peek, so no brief watch and no auto-summary.
  app.get('/api/sessions/:id/stations', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    const found = await index.detail(id);
    if (found === null) throw notFound();
    return ok(c, found.brief.stations);
  });

  app.get('/api/sessions/:id/timeline', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    const limit = LimitSchema.default(TIMELINE_DEFAULT_LIMIT).parse(c.req.query('limit'));
    const found = await index.detail(id);
    if (found === null) throw notFound();
    return ok(c, pageTimeline(entriesToTimeline(found.chain), c.req.query('before'), limit));
  });

  app.post('/api/sessions/:id/seen', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    const body = await parseBody(c, SeenBodySchema);
    if (index.get(id) === null) throw notFound();
    await state.markSeen(id, body.stationUuid);
    // "Mark unseen" asks for the session back, also out of Quiet.
    if (body.stationUuid === null && state.placementOf(id)?.group?.place === 'quiet') await state.clearPlace(id);
    return ok(c, await index.refresh(id));
  });

  // Atrium's own settings (today: whether summaries are written without being asked for).
  app.get('/api/settings', (c) => ok(c, state.settings));

  app.patch('/api/settings', async (c) => {
    const body = await parseBody(c, PatchSettingsBodySchema);
    if (Object.keys(body).length === 0) throw new HttpError(400, 'bad_request', 'Nothing to change.');
    return ok(c, await state.setSettings(body));
  });

  app.patch('/api/sessions/:id', async (c) => {
    const id = sessionIdParam(c.req.param('id'));
    const body = await parseBody(c, PatchSessionBodySchema);
    if (Object.keys(body).length === 0) throw new HttpError(400, 'bad_request', 'Nothing to change.');
    const last = index.get(id)?.tail.at(-1);
    if (last === undefined) throw notFound();
    if (body.pinned !== undefined) await state.setPinned(id, body.pinned);
    if (body.archived !== undefined) await state.setArchived(id, body.archived);
    if (body.place !== undefined || body.sortAt !== undefined) {
      const { place, sortAt } = body;
      // Putting a session away says its last turn has been dealt with.
      if (place === 'quiet') await state.markSeen(id, last.uuid);
      await state.setPlacement(id, last.uuid, { ...(place !== undefined && { place }), ...(sortAt !== undefined && { sortAt }) });
    }
    if (body.title !== undefined) await renameOrFail(rename, id, body.title);
    return ok(c, await index.refresh(id));
  });
}

async function canvasOf(deps: AppDeps, id: string): ReturnType<CanvasLike['list']> {
  if (deps.canvas) return deps.canvas.list(id);
  if (deps.canvasStore) return deps.canvasStore.listAll(id);
  return { visuals: [], unreadable: [] };
}

async function renameOrFail(rename: RenameFn, id: string, title: string): Promise<void> {
  try {
    await rename(id, title);
  } catch (err) {
    console.error('atrium: renaming session failed', err);
    throw new HttpError(502, 'rename_failed', 'Could not rename the session.');
  }
}

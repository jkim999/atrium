import type { Hono } from 'hono';
import { z } from 'zod';
import {
  CanvasActionSchema, PositionsSchema,
  type CanvasAction, type OptionsSpec, type ServerEvent, type Visual,
} from '../../shared/schema';
import { SESSION_ID_RE } from '../../shared/text';
import { cleanText, feedbackMessage, pendingChanges, resolveTarget } from '../canvas/feedback';
import { CanvasStore, type VisualChange, type VisualRemoval } from '../canvas/store';
import { HttpError, ok, parseBody } from './envelope';

/** What the feedback route needs from the run hub. */
export interface CanvasHub {
  has(sessionId: string): boolean;
  send(sessionId: string, text: string): { uuid: string } | Promise<{ uuid: string }>;
}

export type CanvasRouteDeps = {
  canvas: CanvasStore;
  hub: CanvasHub;
  sockets: { toSession(sessionId: string, e: ServerEvent): void };
  /** Whether the index knows the session; an unknown id never reaches the canvas store. */
  known?: (sessionId: string) => boolean;
};

/** Visuals for the session-detail route. */
export async function visualsForDetail(
  store: CanvasStore, sessionId: string,
): Promise<{ visuals: Visual[]; unreadableVisuals: { id: string; raw: string }[] }> {
  const { visuals, unreadable } = await store.listAll(sessionId);
  return { visuals, unreadableVisuals: unreadable };
}

const PutBody = z.object({ spec: z.unknown(), positions: PositionsSchema.optional(), baseRevision: z.number().int() });
const FeedbackBody = z.object({ visualId: z.string().min(1), action: CanvasActionSchema });

function sessionIdParam(raw: string): string {
  if (!SESSION_ID_RE.test(raw)) throw new HttpError(400, 'bad_id', 'Session id is not valid.');
  return raw;
}

function noVisual(): HttpError {
  return new HttpError(404, 'no_such_visual', 'There is no such visual on this canvas.');
}

function specIssues(err: z.ZodError): string {
  const i = err.issues[0];
  return i ? `${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}` : 'Invalid spec.';
}

function conflictResponse(c: Parameters<typeof ok>[0], visual: Visual): Response {
  return c.json(
    { ok: false, error: { code: 'conflict', message: 'Claude changed this visual after the revision you edited; the current version is attached.', data: visual } },
    409,
  );
}

/** Reject actions that do not fit the visual; returns the cleaned action. */
function checkAction(v: Visual, action: CanvasAction): CanvasAction {
  switch (action.type) {
    case 'ask': {
      const text = cleanText(action.text);
      if (text === '') throw new HttpError(400, 'empty_text', 'Write a question or comment to send.');
      if (resolveTarget(v, action.target) === null) {
        throw new HttpError(404, 'no_such_target', 'The selected item is no longer on this visual.');
      }
      return { ...action, text };
    }
    case 'choose': {
      if (v.kind !== 'options') throw new HttpError(400, 'wrong_kind', 'Only an options visual can be chosen from.');
      if (!(v.spec as OptionsSpec).options.some((o) => o.id === action.optionId)) {
        throw new HttpError(404, 'no_such_target', 'That option is no longer on this visual.');
      }
      return action.note === undefined ? action : { ...action, note: cleanText(action.note) };
    }
    case 'approve_plan':
      if (v.kind !== 'plan') throw new HttpError(400, 'wrong_kind', 'Only a plan can be approved.');
      return action.note === undefined ? action : { ...action, note: cleanText(action.note) };
    case 'send_edits':
      if (pendingChanges(v).length === 0) throw new HttpError(400, 'no_changes', 'There are no edits to send.');
      return action;
  }
}

async function applyAction(store: CanvasStore, sessionId: string, v: Visual, action: CanvasAction): Promise<Visual> {
  if (action.type !== 'choose') return v;
  const spec = { ...(v.spec as OptionsSpec), chosen: action.optionId };
  const result = await store.updateFromOwner(sessionId, v.id, spec, undefined, v.revision, { markSent: true });
  if ('conflict' in result) throw new HttpError(409, 'conflict', 'The visual changed while you were choosing; try again.');
  return result;
}

export function registerCanvasRoutes(app: Hono, deps: CanvasRouteDeps): void {
  const { canvas, hub, sockets } = deps;
  const sessionOf = (raw: string): string => {
    const id = sessionIdParam(raw);
    if (deps.known !== undefined && !deps.known(id)) throw new HttpError(404, 'not_found', 'Session not found.');
    return id;
  };

  canvas.on('changed', ({ sessionId, visual }: VisualChange) => {
    sockets.toSession(sessionId, { type: 'visual.changed', sessionId, visual });
  });
  canvas.on('removed', ({ sessionId, id }: VisualRemoval) => {
    sockets.toSession(sessionId, { type: 'visual.removed', sessionId, visualId: id });
  });

  app.put('/api/sessions/:id/visuals/:visualId', async (c) => {
    const sessionId = sessionOf(c.req.param('id'));
    const body = await parseBody(c, PutBody);
    const current = await canvas.get(sessionId, c.req.param('visualId'));
    if (!current) throw noVisual();
    const spec = CanvasStore.parseSpec(current.kind, body.spec);
    if (!spec.success) throw new HttpError(400, 'bad_spec', specIssues(spec.error));
    const result = await canvas.updateFromOwner(sessionId, current.id, spec.data, body.positions, body.baseRevision);
    return 'conflict' in result ? conflictResponse(c, result.conflict) : ok(c, result);
  });

  app.delete('/api/sessions/:id/visuals/:visualId', async (c) => {
    const sessionId = sessionOf(c.req.param('id'));
    if (!(await canvas.get(sessionId, c.req.param('visualId')))) throw noVisual();
    return ok(c, await canvas.remove(sessionId, c.req.param('visualId')));
  });

  app.post('/api/sessions/:id/canvas/feedback', async (c) => {
    const sessionId = sessionOf(c.req.param('id'));
    const body = await parseBody(c, FeedbackBody);
    const found = await canvas.get(sessionId, body.visualId);
    if (!found) throw noVisual();
    const action = checkAction(found, body.action);
    if (!hub.has(sessionId)) {
      throw new HttpError(409, 'not_running', 'This session is not running in Atrium, so Claude cannot be sent a message.');
    }
    const visual = await applyAction(canvas, sessionId, found, action);
    let uuid: string;
    try {
      ({ uuid } = await hub.send(sessionId, feedbackMessage(visual, action)));
    } catch (err) {
      // Claude was never told: a choice must not stay recorded as made.
      if (visual !== found) await canvas.revert(sessionId, visual, found);
      throw err;
    }
    const settled = action.type === 'send_edits' ? await canvas.markSent(sessionId, visual.id, visual.spec) : visual;
    return ok(c, { uuid, visual: settled });
  });
}

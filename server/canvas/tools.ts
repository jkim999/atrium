import { z } from 'zod';
import {
  EdgeKindSchema, NodeKindSchema,
  MAX_EDGES, MAX_NODES, MAX_OPTIONS, MAX_SEQUENCE_STEPS, MAX_PLAN_STEPS, MAX_TABLE_CELLS,
  type Visual, type VisualKind,
} from '../../shared/schema';
import { specId, str, title } from '../../shared/schema/limits';
import { CanvasError, CanvasStore } from './store';

export type CanvasToolDef = {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  handler(args: unknown): Promise<{ text: string; isError?: boolean }>;
};

type Result = { text: string; isError?: boolean };

export const READ_CANVAS_BUDGET = 24_000;
const SEEN_SENTENCE =
  'The user can see it on the canvas and may select parts of it, edit it, or answer through it; their actions arrive as messages starting [canvas].';

const LIMITS =
  `Limits: at most ${MAX_NODES} nodes, ${MAX_EDGES} edges, ${MAX_SEQUENCE_STEPS} sequence steps, ${MAX_PLAN_STEPS} plan steps, ${MAX_OPTIONS} options, ${MAX_TABLE_CELLS} table cells; every string at most 400 characters, titles at most 80.`;
const REUSE =
  'Give every id a short stable slug (for example "gateway", "step-2") and reuse the same ids when you later change the visual. To change a visual that already exists, call update_visual with its id (it replaces the whole spec) rather than drawing a near-duplicate. After drawing, do not repeat the visual\'s content as text; add only what the picture cannot say.';

const id = (what: string) => specId.describe(`Short stable slug identifying this ${what}; unique within the visual and reusable on update.`);
const label = (what: string) => str.describe(`Short label for this ${what}.`);
const titleField = title.describe('Short title of the visual, shown on its tab (at most 80 characters).');

const diagramShape = {
  title: titleField,
  direction: z.enum(['LR', 'TB']).optional().describe('Layout direction: LR (left to right, default) or TB (top to bottom).'),
  nodes: z.array(z.object({
    id: id('node'), label: label('node'), kind: NodeKindSchema.describe('What the node is: service, store, queue, client, external, actor, file, function or note.'),
    detail: str.optional().describe('Extra detail shown when the node is selected.'),
    group: specId.optional().describe('Id of a group in `groups` this node belongs to.'),
  })).max(MAX_NODES).describe(`The boxes. At most ${MAX_NODES}.`),
  edges: z.array(z.object({
    id: specId.optional().describe('Optional edge id; defaults to "<from>-><to>".'),
    from: specId.describe('Id of the source node.'), to: specId.describe('Id of the target node.'),
    label: str.optional().describe('Short label on the arrow, such as what flows or the call name.'),
    kind: EdgeKindSchema.optional().describe('data (default), call, depends or event.'),
  })).max(MAX_EDGES).describe(`The arrows between nodes; from/to must be node ids. At most ${MAX_EDGES}.`),
  groups: z.array(z.object({ id: id('group'), label: label('group') })).optional().describe('Optional named boxes that enclose several nodes.'),
};

const planShape = {
  title: titleField,
  phases: z.array(z.object({
    id: id('phase'), title: title.describe('Phase title.'),
    steps: z.array(z.object({
      id: id('step'), title: title.describe('Step title.'), detail: str.optional().describe('Optional longer explanation of the step.'),
      status: z.enum(['todo', 'doing', 'done', 'blocked', 'skipped']).describe('Current status of the step.'),
    })).describe('Steps of this phase, in order.'),
  })).describe(`Ordered phases, each with ordered steps. At most ${MAX_PLAN_STEPS} steps in total.`),
};

const optionsShape = {
  title: titleField,
  question: str.describe('The decision being asked, phrased as a question.'),
  options: z.array(z.object({
    id: id('option'), title: title.describe('Option name.'), summary: str.describe('One or two sentences on what this option is.'),
    pros: z.array(str).max(MAX_OPTIONS).describe('Short advantages.'), cons: z.array(str).max(MAX_OPTIONS).describe('Short drawbacks.'),
    recommended: z.boolean().optional().describe('True on at most one option: the one you recommend.'),
  })).max(MAX_OPTIONS).describe(`The alternatives to choose from. At most ${MAX_OPTIONS}.`),
};

const sequenceShape = {
  title: titleField,
  participants: z.array(z.object({ id: id('participant'), label: label('participant') })).describe('The lifelines, left to right.'),
  steps: z.array(z.object({
    id: id('step'), from: specId.describe('Id of the sending participant.'), to: specId.describe('Id of the receiving participant.'),
    label: label('message'), kind: z.enum(['sync', 'async', 'reply']).describe('sync call, async message, or reply.'),
    note: str.optional().describe('Optional note shown with the step.'),
  })).max(MAX_SEQUENCE_STEPS).describe(`The messages in time order. At most ${MAX_SEQUENCE_STEPS}.`),
};

const tableShape = {
  title: titleField,
  columns: z.array(z.object({ id: id('column'), label: label('column') })).describe('Column headers, left to right.'),
  rows: z.array(z.object({
    id: id('row'), cells: z.record(z.string(), str).describe('Cell text keyed by column id. The first column identifies the row.'),
  })).describe(`Rows. Columns times rows must not exceed ${MAX_TABLE_CELLS} cells.`),
};

/** "path: message" for every zod issue, joined by "; ". */
export function formatIssues(err: z.ZodError): string {
  return err.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
}

const view = (v: Visual) => ({ id: v.id, kind: v.kind, title: v.title, revision: v.revision, origin: v.origin, spec: v.spec });
const indexLine = (v: Visual) => ({ id: v.id, kind: v.kind, title: v.title, revision: v.revision, origin: v.origin });
const bad = (text: string): Result => ({ text, isError: true });

function conflictResult(v: Visual, baseRevision: number | undefined): Result {
  const since = baseRevision === undefined
    ? `The user has edited this visual since you last wrote it (it is now revision ${v.revision}).`
    : `The user has edited this visual since revision ${baseRevision}.`;
  return bad(
    `${since} Your change was not applied. Their version is current, shown below; rebuild your change on top of it and call update_visual again with baseRevision ${v.revision}.\n${JSON.stringify(view(v))}`,
  );
}

type DrawCfg = { name: string; kind: VisualKind; shape: z.ZodRawShape; description: string };

function drawTool(store: CanvasStore, sessionId: () => string, cfg: DrawCfg): CanvasToolDef {
  const input = z.object(cfg.shape);
  return {
    name: cfg.name,
    description: cfg.description,
    shape: cfg.shape,
    async handler(args) {
      const parsed = input.safeParse(args);
      if (!parsed.success) return bad(formatIssues(parsed.error));
      const { title: visualTitle, ...fields } = parsed.data as { title: string } & Record<string, unknown>;
      const spec = CanvasStore.parseSpec(cfg.kind, fields);
      if (!spec.success) return bad(formatIssues(spec.error));
      try {
        const v = await store.createFromAgent(sessionId(), cfg.kind, visualTitle, spec.data);
        return { text: `${JSON.stringify({ id: v.id, revision: v.revision })}\n${SEEN_SENTENCE}` };
      } catch (err) {
        if (err instanceof CanvasError) return bad(err.message);
        throw err;
      }
    },
  };
}

const UpdateInput = z.object({
  id: z.string().min(1), baseRevision: z.number().int().optional(), title: title.optional(), spec: z.record(z.string(), z.unknown()),
});

const updateShape = {
  id: z.string().describe('Id of the visual to change, as returned when it was drawn or listed by read_canvas.'),
  baseRevision: z.number().int().optional().describe('The revision you last saw. If the user has edited the visual since, the call fails and returns their version instead of overwriting it.'),
  title: title.optional().describe('New title; omit to keep the current one.'),
  spec: z.record(z.string(), z.unknown()).describe('The complete new spec for the visual, in the same fields its draw tool takes except title (for a diagram: direction, nodes, edges, groups). It replaces the old spec entirely, so include everything that should remain.'),
};

function updateTool(store: CanvasStore, sessionId: () => string): CanvasToolDef {
  return {
    name: 'update_visual',
    description:
      `Change a visual already on the canvas, replacing its whole spec. Prefer this to drawing a near-duplicate whenever a visual evolves. Pass the id returned when you drew it, the complete new spec (same fields as the matching draw tool, without title), optionally a new title, and baseRevision, the revision you last saw. If the user has edited the visual since that revision, nothing is overwritten: the call fails and returns the user's current version so you can rebase your change on it. Keep the ids you used before so the user's view and selections carry over. ${LIMITS} After updating, do not repeat the content as text.`,
    shape: updateShape,
    async handler(args) {
      const parsed = UpdateInput.safeParse(args);
      if (!parsed.success) return bad(formatIssues(parsed.error));
      const { id: visualId, baseRevision, title: newTitle, spec } = parsed.data;
      const current = await store.get(sessionId(), visualId);
      if (!current) return bad(`There is no visual with id "${visualId}". Call read_canvas to list the visuals on the canvas.`);
      const checked = CanvasStore.parseSpec(current.kind, spec);
      if (!checked.success) return bad(`${formatIssues(checked.error)} (this is a ${current.kind} visual)`);
      const result = await store.updateFromAgent(sessionId(), visualId, checked.data, newTitle, baseRevision);
      if ('conflict' in result) return conflictResult(result.conflict, baseRevision);
      return { text: `${JSON.stringify({ id: result.id, revision: result.revision })}\n${SEEN_SENTENCE}` };
    },
  };
}

function readText(visuals: Visual[]): string {
  let used = 0;
  const entries = visuals.map((v) => {
    const full = view(v);
    const size = JSON.stringify(full.spec).length;
    if (used + size <= READ_CANVAS_BUDGET) {
      used += size;
      return full;
    }
    return { ...indexLine(v), note: `Spec omitted to save space; call read_canvas with id "${v.id}" to read it.` };
  });
  return JSON.stringify(entries);
}

function readTool(store: CanvasStore, sessionId: () => string): CanvasToolDef {
  const shape = { id: z.string().optional().describe('Id of one visual to read in full. Omit to list every visual on the canvas.') };
  return {
    name: 'read_canvas',
    description:
      'Read the canvas as it is now, including any edits the user has made. With no id it returns every visual (id, kind, title, revision, origin, and spec); if the canvas is large, later visuals come back as an index line only, and you call read_canvas again with that id. origin "owner" means the user changed it last. Call this before changing a visual the user may have edited, and when a [canvas] message says the user edited something.',
    shape,
    async handler(args) {
      const parsed = z.object(shape).safeParse(args ?? {});
      if (!parsed.success) return bad(formatIssues(parsed.error));
      const visuals = await store.list(sessionId());
      if (parsed.data.id === undefined) return { text: visuals.length === 0 ? 'The canvas is empty.' : readText(visuals) };
      const one = visuals.find((v) => v.id === parsed.data.id);
      if (!one) return bad(`There is no visual with id "${parsed.data.id}". Existing ids: ${visuals.map((v) => v.id).join(', ') || 'none'}.`);
      return { text: JSON.stringify(view(one)) };
    },
  };
}

const DRAWS: DrawCfg[] = [
  {
    name: 'draw_diagram', kind: 'diagram', shape: diagramShape,
    description: `Draw an architecture, data-flow or dependency diagram on the canvas the user sees beside the conversation: nodes (services, stores, queues, files, functions, actors...) joined by labelled edges, optionally grouped. Use it instead of prose when you are explaining how parts connect; one diagram per idea, not decoration. Every edge must name existing node ids. ${LIMITS} ${REUSE}`,
  },
  {
    name: 'draw_plan', kind: 'plan', shape: planShape,
    description: `Put a phased plan on the canvas: phases containing steps, each with a status (todo, doing, done, blocked, skipped). Use it when you propose multi-step work the user may want to reorder, skip or approve before you start; they can approve it and you will receive a [canvas] message. Mark progress by calling update_visual with changed statuses rather than drawing a new plan. ${LIMITS} ${REUSE}`,
  },
  {
    name: 'draw_options', kind: 'options', shape: optionsShape,
    description: `Put a decision on the canvas: a question and 2 to ${MAX_OPTIONS} options, each with a summary, pros and cons, and at most one marked recommended. Use it when the user must choose between real alternatives; their pick arrives as a [canvas] message and you should proceed with it. Do not use it for questions with a free-text answer. ${LIMITS} ${REUSE}`,
  },
  {
    name: 'draw_sequence', kind: 'sequence', shape: sequenceShape,
    description: `Draw a sequence diagram: participants as lifelines and ordered messages between them (sync, async or reply). Use it to show who calls whom in what order, such as a request path or a protocol exchange. Every step's from and to must be participant ids. ${LIMITS} ${REUSE}`,
  },
  {
    name: 'draw_table', kind: 'table', shape: tableShape,
    description: `Put a table on the canvas: columns and rows of short text cells, keyed by column id. Use it for entities and fields, comparison matrices or inventories that read badly as prose. The first column identifies each row. ${LIMITS} ${REUSE}`,
  },
];

/** The canvas tools for one session; `sessionId` is read at call time. */
export function canvasTools(store: CanvasStore, sessionId: () => string): CanvasToolDef[] {
  return [...DRAWS.map((cfg) => drawTool(store, sessionId, cfg)), updateTool(store, sessionId), readTool(store, sessionId)];
}

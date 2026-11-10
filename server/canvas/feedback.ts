import { diffSpec } from '../../shared/canvas-diff';
import type {
  CanvasAction, CanvasTarget, DiagramSpec, OptionsSpec, PlanSpec, SequenceSpec, TableSpec, Visual,
} from '../../shared/schema';

export const MAX_FEEDBACK_TEXT = 2000;

/** Trim, collapse whitespace, strip control characters, cap length. Safe to apply twice. */
export function cleanText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = raw.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > MAX_FEEDBACK_TEXT ? flat.slice(0, MAX_FEEDBACK_TEXT).trimEnd() : flat;
}

export type ResolvedTarget = { kind: string; /** Already quoted as it should read in the sentence. */ phrase: string };

/** Agent-written text, quoted: an inner `"` becomes `”` so it cannot close the quote and speak as the user. */
const q = (s: string): string => `"${cleanText(s).replaceAll('"', '”')}"`;

function resolveNode(v: Visual, id: string): string | undefined {
  if (v.kind === 'diagram') return (v.spec as DiagramSpec).nodes.find((n) => n.id === id)?.label;
  if (v.kind === 'sequence') return (v.spec as SequenceSpec).participants.find((p) => p.id === id)?.label;
  return undefined;
}

function resolveEdge(v: Visual, id: string): string | undefined {
  if (v.kind !== 'diagram') return undefined;
  const spec = v.spec as DiagramSpec;
  const edge = spec.edges.find((e) => e.id === id);
  if (!edge) return undefined;
  const label = (nodeId: string): string => spec.nodes.find((n) => n.id === nodeId)?.label ?? nodeId;
  return `${q(label(edge.from))} → ${q(label(edge.to))}`;
}

function resolveStep(v: Visual, id: string): string | undefined {
  if (v.kind === 'plan') {
    return (v.spec as PlanSpec).phases.flatMap((p) => p.steps).find((s) => s.id === id)?.title;
  }
  if (v.kind === 'sequence') return (v.spec as SequenceSpec).steps.find((s) => s.id === id)?.label;
  return undefined;
}

function resolveRow(v: Visual, id: string): string | undefined {
  if (v.kind !== 'table') return undefined;
  const spec = v.spec as TableSpec;
  const row = spec.rows.find((r) => r.id === id);
  if (!row) return undefined;
  const first = spec.columns[0];
  return (first && row.cells[first.id]) || row.id;
}

/** What the target is called in the ask sentence, or `null` when it no longer exists. */
export function resolveTarget(v: Visual, target: CanvasTarget): ResolvedTarget | null {
  if (target.kind === 'visual') return { kind: 'visual', phrase: '' };
  const id = target.id;
  if (id === undefined) return null;
  if (target.kind === 'edge') {
    const phrase = resolveEdge(v, id);
    return phrase === undefined ? null : { kind: 'edge', phrase };
  }
  const label =
    target.kind === 'node' ? resolveNode(v, id)
    : target.kind === 'step' ? resolveStep(v, id)
    : target.kind === 'row' ? resolveRow(v, id)
    : v.kind === 'options' ? (v.spec as OptionsSpec).options.find((o) => o.id === id)?.title
    : undefined;
  return label === undefined ? null : { kind: target.kind, phrase: q(label) };
}

/** The sentences describing the owner's unsent edits. */
export function pendingChanges(v: Visual): string[] {
  return diffSpec(v.kind, v.agentSpec, v.spec);
}

function ask(v: Visual, target: CanvasTarget, text: string): string {
  const head = `[canvas] On the ${v.kind} ${q(v.title)} (id ${v.id}, revision ${v.revision})`;
  const resolved = resolveTarget(v, target);
  const says = `says: ${cleanText(text)}`;
  if (target.kind === 'visual') return `${head} the user ${says}`;
  const phrase = resolved?.phrase ?? q(target.id ?? '');
  return `${head} the user selected the ${target.kind} ${phrase} and ${says}`;
}

function withNote(sentence: string, note: string | undefined): string {
  const clean = note === undefined ? '' : cleanText(note);
  return clean === '' ? sentence : `${sentence} Note: ${clean}`;
}

function choose(v: Visual, optionId: string, note: string | undefined): string {
  const spec = v.spec as OptionsSpec;
  const title = spec.options.find((o) => o.id === optionId)?.title ?? optionId;
  return withNote(`[canvas] For ${q(spec.question)} (id ${v.id}) the user chose ${q(title)}.`, note);
}

/** The user message Claude receives for an owner action on `v` (already in its post-action state). */
export function feedbackMessage(v: Visual, a: CanvasAction): string {
  switch (a.type) {
    case 'ask':
      return ask(v, a.target, a.text);
    case 'choose':
      return choose(v, a.optionId, a.note);
    case 'approve_plan':
      return withNote(`[canvas] The user approved the plan ${q(v.title)} (id ${v.id}, revision ${v.revision}).`, a.note);
    case 'send_edits':
      return (
        `[canvas] The user edited the ${v.kind} ${q(v.title)} (id ${v.id}). ` +
        `Their edits are now the current version; read_canvas returns it. ` +
        `Changes: ${pendingChanges(v).join('; ')}. Treat these as the user's intended design.`
      );
  }
}

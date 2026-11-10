import type {
  DiagramSpec, OptionsSpec, PlanSpec, SequenceSpec, TableSpec, VisualKind, VisualSpec,
} from './schema/visual';

type IdItem = { id: string };
type Ids = { added: string[]; changed: string[]; removed: string[] };

/** Quoted label; an inner `"` becomes `”` so the text cannot close the quote (it reaches Claude as the user's words). */
const q = (s: string): string => `"${s.replaceAll('"', '”')}"`;

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

function index<T extends IdItem>(items: readonly T[]): Map<string, T> {
  return new Map(items.map((i) => [i.id, i]));
}

function idDiff<T extends IdItem>(before: readonly T[], after: readonly T[]): Ids {
  const b = index(before);
  const a = index(after);
  return {
    added: after.filter((x) => !b.has(x.id)).map((x) => x.id),
    changed: after.filter((x) => b.has(x.id) && !same(b.get(x.id), x)).map((x) => x.id),
    removed: before.filter((x) => !a.has(x.id)).map((x) => x.id),
  };
}

const merge = (...parts: Ids[]): Ids => ({
  added: parts.flatMap((p) => p.added),
  changed: parts.flatMap((p) => p.changed),
  removed: parts.flatMap((p) => p.removed),
});

function planSteps(p: PlanSpec): (PlanSpec['phases'][number]['steps'][number] & { phaseId: string })[] {
  return (p.phases ?? []).flatMap((ph) => ph.steps.map((s) => ({ ...s, phaseId: ph.id })));
}

// ---------- diagram ----------
function diffDiagram(before: DiagramSpec, after: DiagramSpec): string[] {
  const out: string[] = [];
  const bn = index(before.nodes ?? []);
  const an = index(after.nodes ?? []);
  for (const n of after.nodes ?? []) {
    const old = bn.get(n.id);
    if (!old) { out.push(`added node ${q(n.label)}`); continue; }
    if (old.label !== n.label) out.push(`renamed node ${q(old.label)} to ${q(n.label)}`);
    for (const f of ['kind', 'detail', 'group'] as const) {
      if (old[f] !== n[f]) out.push(`changed node ${q(n.label)} (${f})`);
    }
  }
  for (const n of before.nodes ?? []) if (!an.has(n.id)) out.push(`removed node ${q(n.label)}`);

  const label = (m: Map<string, { label: string }>, id: string): string => m.get(id)?.label ?? id;
  const be = index(before.edges ?? []);
  const ae = index(after.edges ?? []);
  for (const e of after.edges ?? []) {
    const old = be.get(e.id);
    const name = `${q(label(an, e.from))} → ${q(label(an, e.to))}`;
    if (!old) {
      out.push(`added edge ${name}${e.label ? ` (label ${q(e.label)})` : ''}`);
    } else if (old.from !== e.from || old.to !== e.to || old.kind !== e.kind) {
      out.push(`changed edge ${name}`);
    } else if (old.label !== e.label) {
      out.push(e.label ? `relabelled edge ${name} to ${q(e.label)}` : `changed edge ${name}`);
    }
  }
  for (const e of before.edges ?? []) {
    if (!ae.has(e.id)) out.push(`removed edge ${q(label(bn, e.from))} → ${q(label(bn, e.to))}`);
  }
  out.push(...diffNamed('group', before.groups ?? [], after.groups ?? []));
  if (before.direction !== after.direction) out.push(`changed direction ${q(after.direction)}`);
  return out;
}

/** added/removed/changed sentences for items that have a `label` or `title`. */
function diffNamed<T extends IdItem & { label?: string; title?: string }>(
  thing: string, before: readonly T[], after: readonly T[],
): string[] {
  const name = (x: T): string => x.label ?? x.title ?? x.id;
  const b = index(before);
  const a = index(after);
  const out: string[] = [];
  for (const x of after) {
    const old = b.get(x.id);
    if (!old) out.push(`added ${thing} ${q(name(x))}`);
    else if (!same(old, x)) out.push(`changed ${thing} ${q(name(x))}`);
  }
  for (const x of before) if (!a.has(x.id)) out.push(`removed ${thing} ${q(name(x))}`);
  return out;
}

// ---------- plan ----------
function longestIncreasing(seq: number[]): Set<number> {
  const best: number[][] = [];
  seq.forEach((v, i) => {
    let chain: number[] = [];
    for (let j = 0; j < i; j++) {
      const prev = best[j] ?? [];
      if ((seq[j] ?? 0) < v && prev.length > chain.length) chain = prev;
    }
    best.push([...chain, i]);
  });
  const top = best.reduce<number[]>((m, c) => (c.length > m.length ? c : m), []);
  return new Set(top);
}

function movedStepIds(before: PlanSpec, after: PlanSpec): Set<string> {
  const bs = planSteps(before);
  const as = planSteps(after);
  const bIndex = new Map(bs.map((s, i) => [s.id, i]));
  const common = as.filter((s) => bIndex.has(s.id));
  const keep = longestIncreasing(common.map((s) => bIndex.get(s.id) ?? 0));
  const moved = new Set<string>();
  common.forEach((s, i) => {
    const old = bs[bIndex.get(s.id) ?? 0];
    if (!keep.has(i) || old?.phaseId !== s.phaseId) moved.add(s.id);
  });
  return moved;
}

function moveSentence(after: PlanSpec, id: string): string {
  const phase = (after.phases ?? []).find((ph) => ph.steps.some((s) => s.id === id));
  const steps = phase?.steps ?? [];
  const at = steps.findIndex((s) => s.id === id);
  const me = steps[at];
  const next = steps[at + 1];
  const target = next ? `before ${q(next.title)}` : `to the end of ${q(phase?.title ?? '')}`;
  return `moved step ${q(me?.title ?? id)} ${target}`;
}

function diffPlan(before: PlanSpec, after: PlanSpec): string[] {
  const out: string[] = [];
  const bs = index(planSteps(before));
  const as = index(planSteps(after));
  const moved = movedStepIds(before, after);
  for (const s of planSteps(after)) {
    const old = bs.get(s.id);
    if (!old) { out.push(`added step ${q(s.title)}`); continue; }
    if (old.title !== s.title) out.push(`renamed step ${q(old.title)} to ${q(s.title)}`);
    if (old.status !== s.status) out.push(`marked step ${q(s.title)} as ${s.status}`);
    if (old.detail !== s.detail) out.push(`changed step ${q(s.title)}`);
    if (moved.has(s.id)) out.push(moveSentence(after, s.id));
  }
  for (const s of planSteps(before)) if (!as.has(s.id)) out.push(`removed step ${q(s.title)}`);
  const plain = (p: PlanSpec): { id: string; title: string }[] =>
    (p.phases ?? []).map((ph) => ({ id: ph.id, title: ph.title }));
  out.push(...diffNamed('phase', plain(before), plain(after)));
  return out;
}

// ---------- options / sequence / table ----------
function diffOptions(before: OptionsSpec, after: OptionsSpec): string[] {
  const out: string[] = [];
  const bo = index(before.options ?? []);
  const ao = index(after.options ?? []);
  for (const o of after.options ?? []) {
    const old = bo.get(o.id);
    if (!old) out.push(`added option ${q(o.title)}`);
    else if (!same(old, o)) out.push(`changed option ${q(o.title)}`);
  }
  for (const o of before.options ?? []) if (!ao.has(o.id)) out.push(`removed option ${q(o.title)}`);
  if (before.question !== after.question) out.push(`changed question ${q(after.question)}`);
  if (before.chosen !== after.chosen) {
    const picked = after.chosen ? ao.get(after.chosen)?.title ?? after.chosen : 'none';
    out.push(`changed choice ${q(picked)}`);
  }
  return out;
}

function diffSequence(before: SequenceSpec, after: SequenceSpec): string[] {
  const out: string[] = [];
  const bp = index(before.participants ?? []);
  const ap = index(after.participants ?? []);
  for (const p of after.participants ?? []) {
    const old = bp.get(p.id);
    if (!old) out.push(`added participant ${q(p.label)}`);
    else if (!same(old, p)) out.push(`changed participant ${q(p.label)}`);
  }
  for (const p of before.participants ?? []) if (!ap.has(p.id)) out.push(`removed participant ${q(p.label)}`);
  const bs = index(before.steps ?? []);
  const as = index(after.steps ?? []);
  for (const s of after.steps ?? []) {
    const old = bs.get(s.id);
    if (!old) { out.push(`added step ${q(s.label)}`); continue; }
    if (old.label !== s.label) out.push(`renamed step ${q(old.label)} to ${q(s.label)}`);
    else if (!same(old, s)) out.push(`changed step ${q(s.label)}`);
  }
  for (const s of before.steps ?? []) if (!as.has(s.id)) out.push(`removed step ${q(s.label)}`);
  return out;
}

function diffTable(before: TableSpec, after: TableSpec): string[] {
  const out: string[] = [];
  const first = (t: TableSpec, r: TableSpec['rows'][number]): string => {
    const col = t.columns?.[0];
    return (col && r.cells[col.id]) || r.id;
  };
  const br = index(before.rows ?? []);
  const ar = index(after.rows ?? []);
  for (const r of after.rows ?? []) {
    const old = br.get(r.id);
    if (!old) out.push(`added row ${q(first(after, r))}`);
    else if (!same(old.cells, r.cells)) out.push(`changed row ${q(first(after, r))}`);
  }
  for (const r of before.rows ?? []) if (!ar.has(r.id)) out.push(`removed row ${q(first(before, r))}`);
  out.push(...diffNamed('column', before.columns ?? [], after.columns ?? []));
  return out;
}

/** Human sentences describing what changed between two specs of the same kind. */
export function diffSpec(kind: VisualKind, before: VisualSpec, after: VisualSpec): string[] {
  switch (kind) {
    case 'diagram': return diffDiagram(before as DiagramSpec, after as DiagramSpec);
    case 'plan': return diffPlan(before as PlanSpec, after as PlanSpec);
    case 'options': return diffOptions(before as OptionsSpec, after as OptionsSpec);
    case 'sequence': return diffSequence(before as SequenceSpec, after as SequenceSpec);
    case 'table': return diffTable(before as TableSpec, after as TableSpec);
  }
}

/** Ids of the addressable things (nodes, edges, steps, options, rows…) that differ. */
export function changedIds(kind: VisualKind, before: VisualSpec, after: VisualSpec): Ids {
  switch (kind) {
    case 'diagram': {
      const [b, a] = [before as DiagramSpec, after as DiagramSpec];
      return merge(idDiff(b.nodes ?? [], a.nodes ?? []), idDiff(b.edges ?? [], a.edges ?? []));
    }
    case 'plan':
      return idDiff(planSteps(before as PlanSpec), planSteps(after as PlanSpec));
    case 'options':
      return idDiff((before as OptionsSpec).options ?? [], (after as OptionsSpec).options ?? []);
    case 'sequence': {
      const [b, a] = [before as SequenceSpec, after as SequenceSpec];
      return merge(idDiff(b.participants ?? [], a.participants ?? []), idDiff(b.steps ?? [], a.steps ?? []));
    }
    case 'table':
      return idDiff((before as TableSpec).rows ?? [], (after as TableSpec).rows ?? []);
  }
}

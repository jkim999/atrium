import { changedIds, diffSpec } from '@shared/canvas-diff';
import type { Visual } from '@shared/schema';

export type ChangeKind = 'added' | 'changed';
/** Which elements of the shown revision to mark. Empty sets when there is nothing to mark. */
export type ChangeMarks = { added: ReadonlySet<string>; changed: ReadonlySet<string> };
export type ActiveChange = {
  marks: ChangeMarks;
  counts: { added: number; changed: number; removed: number };
  /** One sentence per difference, from `diffSpec`. */
  sentences: string[];
};

export const NO_MARKS: ChangeMarks = { added: new Set(), changed: new Set() };

export function markFor(marks: ChangeMarks, id: string): ChangeKind | undefined {
  if (marks.added.has(id)) return 'added';
  return marks.changed.has(id) ? 'changed' : undefined;
}

/**
 * What Claude's latest revision changed, or null when there is nothing to show:
 * the latest revision is the owner's, there is no earlier revision, nothing
 * differs, or the owner dismissed the note for this revision.
 */
export function activeChange(visual: Visual, dismissedRevision: number | undefined): ActiveChange | null {
  if (visual.origin !== 'agent' || visual.previous === undefined) return null;
  if (dismissedRevision === visual.revision) return null;
  const sentences = diffSpec(visual.kind, visual.previous, visual.spec);
  if (sentences.length === 0) return null;
  const ids = changedIds(visual.kind, visual.previous, visual.spec);
  return {
    marks: { added: new Set(ids.added), changed: new Set(ids.changed) },
    counts: { added: ids.added.length, changed: ids.changed.length, removed: ids.removed.length },
    sentences,
  };
}

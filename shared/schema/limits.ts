import { z } from 'zod';

export const MAX_STRING = 400;
export const MAX_TITLE = 80;
export const MAX_ID = 64;
export const MAX_NODES = 60;
export const MAX_EDGES = 120;
export const MAX_SEQUENCE_STEPS = 40;
export const MAX_PLAN_STEPS = 60;
export const MAX_OPTIONS = 8;
export const MAX_TABLE_CELLS = 200;
export const MAX_TAIL = 12;

/** Any free string inside a visual spec. */
export const str = z.string().max(MAX_STRING);
/** A title inside a visual spec. */
export const title = z.string().max(MAX_TITLE);
/** A non-empty identifier inside a visual spec. */
export const specId = z.string().min(1).max(MAX_ID);

/** Report ids that occur more than once in a list. */
export function duplicateIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
  }
  return [...dupes];
}

/** Add one issue per duplicate id, naming it in the message. */
export function checkUnique(ctx: z.RefinementCtx, what: string, ids: readonly string[], path: (string | number)[]): void {
  for (const id of duplicateIds(ids)) {
    ctx.addIssue({ code: 'custom', message: `duplicate ${what} id "${id}"`, path });
  }
}

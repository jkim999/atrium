/** A spec: a markdown file under a `specs` directory, or one named `…-design.md`. */
export const SPEC_RE = /(?:^|\/)specs\/(?:.*\/)?[^/]+\.md$|-design\.md$/i;
/** An implementation plan: a markdown file under a `plans` directory (Claude Code's plan-mode files included). */
export const PLAN_RE = /(?:^|\/)plans\/(?:.*\/)?[^/]+\.md$/i;

export const isSpecPath = (path: string): boolean => SPEC_RE.test(path);
export const isPlanPath = (path: string): boolean => !isSpecPath(path) && PLAN_RE.test(path);

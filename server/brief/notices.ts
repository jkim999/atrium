/**
 * Notice-specific timeline rules: local-command output, the compaction echo that
 * duplicates the "Context compacted" notice, and collapsing runs of repeated notices.
 */
import type { TimelineItem } from '../../shared/schema';
import { collapseWhitespace } from '../../shared/text';
import type { RawEntry } from '../claude/transcript';
import { displayText } from './ansi';
import { between, isCommand, isCompactBoundary, textOf, unescapeXml } from './stations';

type Notice = Extract<TimelineItem, { type: 'notice' }>;

const OUTPUT_OPEN = ['<local-command-stdout>', '<local-command-stderr>'] as const;
const OUTPUT_CLOSE = ['</local-command-stdout>', '</local-command-stderr>'] as const;
const COMPACT_ECHO_PREFIX = 'Compacted';
const BASH_OUTPUT_PREFIXES = ['<bash-stdout>', '<bash-stderr>'] as const;

/** What a `!command` printed: its stdout, then its stderr, as they were before the CLI escaped them. */
function bashOutput(raw: string): string | null {
  const text = raw.trimStart();
  if (!BASH_OUTPUT_PREFIXES.some((p) => text.startsWith(p))) return null;
  const part = (tag: string): string => between(text, [`<${tag}>`], [`</${tag}>`]) ?? '';
  return [part('bash-stdout'), part('bash-stderr')].map((t) => unescapeXml(t).trim()).filter((t) => t !== '').join('\n');
}

/** `system` subtypes that show as an info notice when their cleaned text is non-empty. */
export const NOTICE_SUBTYPES: ReadonlySet<string> = new Set(['informational', 'local_command']);

/**
 * Display text of a local-command output entry (a user `<local-command-stdout>` echo or a
 * `system/local_command`), or of a `system/informational` entry; null for anything else
 * or when nothing is left after cleaning.
 */
export function localOutput(entry: RawEntry): string | null {
  const isSystemNotice = entry.type === 'system' && typeof entry.subtype === 'string' && NOTICE_SUBTYPES.has(entry.subtype);
  const isUserEcho = entry.type === 'user' && entry.isMeta !== true && entry.isCompactSummary !== true;
  if (!isSystemNotice && !isUserEcho) return null;
  const raw = textOf(entry);
  const inner = (isUserEcho ? bashOutput(raw) : null) ?? between(raw, OUTPUT_OPEN, OUTPUT_CLOSE);
  if (inner === null && !isSystemNotice) return null;
  const text = displayText(inner ?? raw).trim();
  return collapseWhitespace(text) === '' ? null : text;
}

/** Entries that sit between a compact boundary and its echo without breaking adjacency. */
const isNeutral = (e: RawEntry): boolean =>
  e.isCompactSummary === true || e.isMeta === true || e.linkOnly === true || isCommand(e);

function neighbourIsBoundary(chain: RawEntry[], from: number, dir: 1 | -1): boolean {
  for (let i = from + dir; i >= 0 && i < chain.length; i += dir) {
    const e = chain[i] as RawEntry;
    if (isCompactBoundary(e)) return true;
    if (!isNeutral(e)) return false;
  }
  return false;
}

/** Uuids of "Compacted…" local-command echoes directly before or after a compact boundary. */
export function suppressedCompactEchoes(chain: RawEntry[]): ReadonlySet<string> {
  const out = new Set<string>();
  chain.forEach((e, i) => {
    if (e.uuid === undefined || !(localOutput(e) ?? '').startsWith(COMPACT_ECHO_PREFIX)) return;
    if (neighbourIsBoundary(chain, i, -1) || neighbourIsBoundary(chain, i, 1)) out.add(e.uuid);
  });
  return out;
}

type Run = { first: Notice; last: Notice; count: number };

const closeRun = (run: Run): Notice => ({
  ...run.first,
  at: run.last.at,
  text: run.count > 1 ? `${run.first.text} (×${run.count})` : run.first.text,
});

/**
 * Collapse consecutive notices (no other item between) with the same level and text into
 * one: first one's id and stationUuid, last one's `at`, and ` (×N)` when N > 1.
 */
export function collapseNoticeRuns(items: TimelineItem[]): TimelineItem[] {
  const out: TimelineItem[] = [];
  let run: Run | null = null;
  for (const item of items) {
    if (item.type === 'notice' && run !== null && item.level === run.first.level && item.text === run.first.text) {
      const current: Run = run;
      run = { first: current.first, last: item, count: current.count + 1 };
      continue;
    }
    if (run !== null) out.push(closeRun(run));
    run = null;
    if (item.type === 'notice') run = { first: item, last: item, count: 1 };
    else out.push(item);
  }
  if (run !== null) out.push(closeRun(run));
  return out;
}

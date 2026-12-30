/** What the working line says: pure text, derived from the entry, the stream and the timeline. */
import type { SessionEntry, TimelineItem, TurnActivity } from '@shared/schema';

/** Claude Code's habit of naming what it is up to. One per turn, picked by when it began. */
export const VERBS = [
  'Brewing', 'Churning', 'Cogitating', 'Conjuring', 'Contemplating', 'Cooking', 'Crafting', 'Deliberating',
  'Distilling', 'Forging', 'Hatching', 'Ideating', 'Marinating', 'Mulling', 'Musing', 'Noodling', 'Percolating',
  'Pondering', 'Puzzling', 'Ruminating', 'Simmering', 'Spelunking', 'Stewing', 'Synthesizing', 'Tinkering',
  'Untangling', 'Whirring', 'Whittling', 'Working', 'Wrangling',
] as const;

export function verbFor(turn: string): string {
  const hash = [...turn].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);
  return VERBS[hash % VERBS.length] ?? 'Working';
}

/** "8s", "2m 04s", "1h 12m". */
export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** "312 tokens", "4.2k tokens", "128k tokens". */
export function tokens(count: number): string {
  if (count < 1000) return `${count} tokens`;
  const thousands = count / 1000;
  return `${thousands < 99.95 ? thousands.toFixed(1).replace(/\.0$/, '') : Math.round(thousands)}k tokens`;
}

/** "Opus 5.6" for `claude-opus-5-6` (with or without a date after it); any other id as it is. */
export function modelName(id: string): string {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[\w+\])?$/.exec(id);
  if (!match) return id;
  const [, family = '', major = '', minor] = match;
  return `${family[0]?.toUpperCase()}${family.slice(1)} ${major}${minor === undefined ? '' : `.${minor}`}`;
}

const runningTool = (name: string): string => `running ${name.replace(/^mcp__.+?__/, '')}`;

/** What the end of the timeline shows Claude doing: `writing`, the running tool's name, or nothing. */
export function visibleStep(items: readonly TimelineItem[]): string | null {
  const last = items.findLast((one) => one.type !== 'user');
  if (last?.type === 'assistant_text' && last.streaming === true) return 'writing';
  const tool = items.findLast((one) => one.type === 'tool' && one.status === 'running' && one.result === undefined);
  if (tool?.type !== 'tool' || tool.stationUuid !== last?.stationUuid) return null;
  return runningTool(tool.name);
}

export type WorkingFacts = {
  entry: Pick<SessionEntry, 'live' | 'running' | 'effort'>;
  /** The stream's account of the turn; it covers the whole turn, so it wins over the index. */
  activity: TurnActivity | null;
  /** `visibleStep` of the loaded timeline. Only a session Atrium runs keeps its timeline moving. */
  step: string | null;
  now: number;
};

/** The parts after the verb, each only when it is known: time, tokens, and the step or the thinking. */
export function workingParts({ entry, activity, step, now }: WorkingFacts): string[] {
  const { running } = entry;
  const startedAt = activity?.startedAt ?? running?.startedAt;
  const written = activity?.outputTokens ?? running?.outputTokens ?? 0;
  const effort = entry.effort === undefined ? null : `${entry.effort} effort`;
  const thinking = activity?.thinking === true ? `thinking${effort === null ? '' : ` with ${effort}`}` : effort;
  const recorded = running?.tool === undefined ? null : runningTool(running.tool);
  return [
    startedAt === undefined ? null : elapsed(now - startedAt),
    written > 0 ? tokens(written) : null,
    (entry.live === 'atrium' ? step : recorded) ?? thinking,
  ].filter((part) => part !== null);
}

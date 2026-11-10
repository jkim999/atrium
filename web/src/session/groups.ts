/** Turns the flat timeline into station groups, with consecutive tool calls folded into runs. */
import type { TimelineItem } from '@shared/schema';

export type UserTurn = Extract<TimelineItem, { type: 'user' }>;
export type ToolCall = Extract<TimelineItem, { type: 'tool' }>;

export type Block =
  | { kind: 'item'; item: Exclude<TimelineItem, { type: 'tool' | 'user' }> }
  | { kind: 'prompt'; item: UserTurn }
  | { kind: 'tools'; id: string; items: ToolCall[] };

export type StationGroup = {
  key: string;
  /** Null only for items that arrived before any station (e.g. a leading notice). */
  stationUuid: string | null;
  blocks: Block[];
  pending: boolean;
};

/** More tool calls than this in one run collapse to a count with the last one visible. */
export const TOOL_RUN_LIMIT = 6;

function addToGroup(group: StationGroup, item: TimelineItem): StationGroup {
  const last = group.blocks[group.blocks.length - 1];
  if (item.type === 'tool') {
    if (last?.kind === 'tools') {
      const run: Block = { ...last, items: [...last.items, item] };
      return { ...group, blocks: [...group.blocks.slice(0, -1), run] };
    }
    return { ...group, blocks: [...group.blocks, { kind: 'tools', id: item.id, items: [item] }] };
  }
  if (item.type === 'user') {
    return { ...group, pending: group.pending || item.pending === true, blocks: [...group.blocks, { kind: 'prompt', item }] };
  }
  return { ...group, blocks: [...group.blocks, { kind: 'item', item }] };
}

function startsGroup(group: StationGroup | undefined, item: TimelineItem): boolean {
  if (!group) return true;
  if (item.type === 'user') return true;
  return item.stationUuid !== null && item.stationUuid !== group.stationUuid;
}

export function groupItems(items: readonly TimelineItem[]): StationGroup[] {
  return items.reduce<StationGroup[]>((groups, item) => {
    const current = groups[groups.length - 1];
    if (!startsGroup(current, item)) {
      return [...groups.slice(0, -1), addToGroup(current as StationGroup, item)];
    }
    const fresh: StationGroup = { key: item.id, stationUuid: item.stationUuid, blocks: [], pending: false };
    return [...groups, addToGroup(fresh, item)];
  }, []);
}

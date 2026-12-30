/**
 * Turns the flat timeline into station groups: consecutive tool calls fold into
 * runs, canvas tool calls and questions stand on their own, entries with
 * nothing to show are dropped and consecutive thinking merges into one block.
 */
import type { TimelineItem } from '@shared/schema';
import { isCanvasTool } from './items/canvas-tool';
import { ASK_TOOL } from './question';

export type UserTurn = Extract<TimelineItem, { type: 'user' }>;
export type ToolCall = Extract<TimelineItem, { type: 'tool' }>;

export type Block =
  | { kind: 'item'; item: Exclude<TimelineItem, { type: 'tool' | 'user' | 'thinking' }> }
  | { kind: 'prompt'; item: UserTurn }
  | { kind: 'thinking'; id: string; texts: string[] }
  | { kind: 'canvas'; item: ToolCall }
  | { kind: 'question'; item: ToolCall }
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
/** In a turn that is over the calls are history: a run longer than this is one line. */
export const ENDED_RUN_LIMIT = 2;

function addToGroup(group: StationGroup, item: TimelineItem): StationGroup {
  const last = group.blocks[group.blocks.length - 1];
  if (item.type === 'thinking') {
    const merged: Block = last?.kind === 'thinking'
      ? { ...last, texts: [...last.texts, item.text] }
      : { kind: 'thinking', id: item.id, texts: [item.text] };
    return { ...group, blocks: [...(last?.kind === 'thinking' ? group.blocks.slice(0, -1) : group.blocks), merged] };
  }
  if (item.type === 'tool' && isCanvasTool(item)) {
    return { ...group, blocks: [...group.blocks, { kind: 'canvas', item }] };
  }
  if (item.type === 'tool' && item.name === ASK_TOOL) {
    return { ...group, blocks: [...group.blocks, { kind: 'question', item }] };
  }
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

/** Real transcripts carry many thinking entries with no text; they say nothing and are not shown. */
const isEmptyThinking = (item: TimelineItem): boolean => item.type === 'thinking' && item.text.trim() === '';

/** A reply cut off before any text arrives finished and empty; only a reply still being written may be blank. */
const isEmptyReply = (item: TimelineItem): boolean =>
  item.type === 'assistant_text' && item.streaming !== true && item.text.trim() === '';

const saysNothing = (item: TimelineItem): boolean => isEmptyThinking(item) || isEmptyReply(item);

export function groupItems(items: readonly TimelineItem[]): StationGroup[] {
  // Built in a local array this call owns. This runs on every streamed delta, so it does not
  // copy the list of groups for each item.
  const groups: StationGroup[] = [];
  for (const item of items) {
    if (saysNothing(item)) continue;
    const current = groups[groups.length - 1];
    if (current !== undefined && !startsGroup(current, item)) {
      groups[groups.length - 1] = addToGroup(current, item);
    } else {
      groups.push(addToGroup({ key: item.id, stationUuid: item.stationUuid, blocks: [], pending: false }, item));
    }
  }
  return groups;
}

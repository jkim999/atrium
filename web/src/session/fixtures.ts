/** Synthetic builders for Session-view tests. Never real transcript data. */
import type { Brief, PermissionRequest, SessionDetail, SessionEntry, Station, TimelineItem, Visual } from '@shared/schema';
import { makeEntry } from '../test-fixtures';

const ACTIVITY = { edits: 0, reads: 0, commands: 0, searches: 0, agents: 0, errors: 0 };

export function makeStation(index: number, partial: Partial<Station> = {}): Station {
  return {
    uuid: `st-${index}`,
    index,
    outcome: 'done',
    seen: true,
    kind: 'prompt',
    at: 10_000 + index * 60_000,
    prompt: `Prompt ${index + 1}`,
    label: `Station ${index + 1}`,
    activity: ACTIVITY,
    toolCalls: 0,
    files: [],
    replyExcerpt: '',
    ...partial,
  };
}

export function makeBrief(partial: Partial<Brief> = {}): Brief {
  return {
    sessionId: 'unset',
    goal: 'Make uploads resumable',
    stations: [makeStation(0), makeStation(1), makeStation(2)],
    files: [],
    tasks: [],
    pending: null,
    delta: null,
    recap: null,
    summary: null,
    unreadableLines: 0,
    ...partial,
  };
}

export function makeDetail(
  partial: Partial<Omit<SessionDetail, 'entry' | 'brief'>> & { entry?: Partial<SessionEntry>; brief?: Partial<Brief> } = {},
): SessionDetail {
  const entry = makeEntry({ live: 'atrium', ...partial.entry });
  return {
    visuals: [],
    unreadableVisuals: [],
    pendingPermissions: [],
    ...partial,
    entry,
    brief: makeBrief({ sessionId: entry.id, ...partial.brief }),
  };
}

export function makeRequest(sessionId: string, partial: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    id: 'req-1',
    sessionId,
    at: 50_000,
    toolName: 'Bash',
    kind: 'tool',
    inputSummary: 'npm test',
    input: { command: 'npm test' },
    allowAlways: true,
    ...partial,
  };
}

/** A one-step plan visual drawn by the agent. */
export function makeVisual(sessionId: string, id: string, title: string, partial: Partial<Visual> = {}): Visual {
  const spec = { phases: [{ id: 'p1', title: 'Phase', steps: [{ id: 's1', title: 'Step', status: 'todo' as const }] }] };
  return {
    id, sessionId, kind: 'plan', title, spec, agentSpec: spec, revision: 1, origin: 'agent',
    createdAt: 1_000, updatedAt: 2_000, ...partial,
  } as Visual;
}

type Of<T extends TimelineItem['type']> = Extract<TimelineItem, { type: T }>;

export function userItem(id: string, text: string, partial: Partial<Of<'user'>> = {}): TimelineItem {
  return { type: 'user', id, stationUuid: id, at: 10_000, text, kind: 'prompt', ...partial };
}

export function textItem(id: string, stationUuid: string, text: string, partial: Partial<Of<'assistant_text'>> = {}): TimelineItem {
  return { type: 'assistant_text', id, stationUuid, at: 11_000, text, ...partial };
}

export function toolItem(id: string, stationUuid: string, partial: Partial<Of<'tool'>> = {}): TimelineItem {
  return {
    type: 'tool', id, stationUuid, at: 12_000, name: 'Bash', summary: 'npm test',
    input: { command: 'npm test' }, result: 'ok', status: 'ok', ...partial,
  };
}

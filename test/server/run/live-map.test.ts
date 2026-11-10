import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { LiveMapper } from '../../../server/run/live-map';

const SID = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const msg = (m: Record<string, unknown>): SDKMessage => m as unknown as SDKMessage;

const assistant = (id: string, content: unknown[], extra: Record<string, unknown> = {}): SDKMessage =>
  msg({
    type: 'assistant', uuid: `u-${id}-${content.length}`, session_id: SID, parent_tool_use_id: null,
    message: { id, role: 'assistant', model: 'claude-sonnet-5-5', content }, ...extra,
  });
const stream = (event: Record<string, unknown>): SDKMessage =>
  msg({ type: 'stream_event', uuid: 's', session_id: SID, parent_tool_use_id: null, event });

function mapper(): LiveMapper {
  const m = new LiveMapper();
  m.setStation(STATION);
  return m;
}

describe('LiveMapper', () => {
  it('system/init -> init with session id and model', () => {
    const events = new LiveMapper().map(msg({ type: 'system', subtype: 'init', session_id: SID, model: 'claude-x', uuid: 'i' }));
    expect(events).toEqual([{ type: 'init', sessionId: SID, model: 'claude-x' }]);
  });

  it('assistant blocks -> items with the timeline id rules', () => {
    const m = mapper();
    const first = m.map(assistant('msg_1', [{ type: 'thinking', thinking: 'hmm' }]));
    const second = m.map(assistant('msg_1', [{ type: 'text', text: 'Hello' }]));
    const third = m.map(assistant('msg_1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test' } }]));
    const items = [...first, ...second, ...third].flatMap((e) => (e.type === 'items' ? e.items : []));
    expect(items.map((i) => [i.type, i.id])).toEqual([
      ['thinking', 'msg_1:h0'], ['assistant_text', 'msg_1:t0'], ['tool', 'toolu_1'],
    ]);
    expect(items.every((i) => i.stationUuid === STATION)).toBe(true);
    expect(items[2]).toMatchObject({ summary: 'npm test', status: 'running', input: { command: 'npm test' } });
  });

  it('the first conversational message starts a turn: turn_started for the queued uuid, then running', () => {
    const m = new LiveMapper();
    m.queued('u-1');
    const events = m.map(stream({ type: 'message_start', message: { id: 'msg_9' } }));
    expect(events).toEqual([{ type: 'turn_started', uuid: 'u-1' }, { type: 'state', state: 'running' }]);
    expect(m.map(stream({ type: 'message_start', message: { id: 'msg_9' } }))).toEqual([]);
  });

  it('prefers user_message_uuid over queue order', () => {
    const m = new LiveMapper();
    m.queued('u-1');
    m.queued('u-2');
    const events = m.map(msg({ ...stream({ type: 'message_start', message: { id: 'm' } }), user_message_uuid: 'u-2' }));
    expect(events[0]).toEqual({ type: 'turn_started', uuid: 'u-2' });
  });

  it('stream text: empty streaming item on content_block_start, deltas against the same id', () => {
    const m = mapper();
    m.map(stream({ type: 'message_start', message: { id: 'msg_2' } }));
    const start = m.map(stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
    expect(start).toEqual([{ type: 'items', items: [expect.objectContaining({ type: 'assistant_text', id: 'msg_2:t0', text: '', streaming: true, stationUuid: STATION })] }]);
    const d1 = m.map(stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Do' } }));
    const d2 = m.map(stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ne' } }));
    expect([...d1, ...d2]).toEqual([{ type: 'delta', itemId: 'msg_2:t0', text: 'Do' }, { type: 'delta', itemId: 'msg_2:t0', text: 'ne' }]);
    m.map(stream({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't', name: 'Bash', input: {} } }));
    const second = m.map(stream({ type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } }));
    expect(second[0]).toMatchObject({ items: [{ id: 'msg_2:t1' }] });
    const final = m.map(assistant('msg_2', [{ type: 'text', text: 'Done' }]));
    expect(final).toEqual([{ type: 'items', items: [expect.objectContaining({ id: 'msg_2:t0', text: 'Done' })] }]);
    expect((final[0] as { items: Array<Record<string, unknown>> }).items[0]?.streaming).toBeUndefined();
  });

  it('ignores non-text deltas', () => {
    const m = mapper();
    m.map(stream({ type: 'message_start', message: { id: 'm' } }));
    m.map(stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }));
    expect(m.map(stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'x' } }))).toEqual([]);
  });

  it('user tool_result -> the tool item updated with result and status', () => {
    const m = mapper();
    m.map(assistant('msg_3', [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'ls' } }]));
    const ok = m.map(msg({
      type: 'user', session_id: SID, parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: 'a\nb', is_error: false }] },
    }));
    expect(ok).toEqual([{ type: 'items', items: [expect.objectContaining({ id: 'toolu_9', name: 'Bash', summary: 'ls', result: 'a\nb', status: 'ok' })] }]);
    m.map(assistant('msg_4', [{ type: 'tool_use', id: 'toolu_10', name: 'Read', input: { file_path: '/x' } }]));
    const bad = m.map(msg({
      type: 'user', session_id: SID, parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_10', content: [{ type: 'text', text: 'nope' }], is_error: true }] },
    }));
    expect(bad[0]).toMatchObject({ items: [{ id: 'toolu_10', status: 'error', result: 'nope' }] });
  });

  it('an API-error assistant message becomes an error notice keyed by its uuid', () => {
    const m = mapper();
    const events = m.map(msg({
      type: 'assistant', uuid: 'err-uuid', session_id: SID, parent_tool_use_id: null, error: 'rate_limit',
      message: { id: 'msg_e', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: rate_limit' }] },
    }));
    const items = events.flatMap((e) => (e.type === 'items' ? e.items : []));
    expect(items).toEqual([expect.objectContaining({ type: 'notice', id: 'err-uuid:n', level: 'error', text: 'API Error: rate_limit' })]);
  });

  it('skips subagent traffic (parent_tool_use_id set), which is not on the main transcript chain', () => {
    const m = mapper();
    expect(m.map(assistant('msg_s', [{ type: 'text', text: 'inner' }], { parent_tool_use_id: 'toolu_1' }))).toEqual([]);
  });

  it('session_state_changed -> state; idle releases messages folded into the turn', () => {
    const m = new LiveMapper();
    m.queued('u-1');
    m.queued('u-2');
    expect(m.map(msg({ type: 'system', subtype: 'session_state_changed', state: 'running', uuid: 'x', session_id: SID })))
      .toEqual([{ type: 'turn_started', uuid: 'u-1' }, { type: 'state', state: 'running' }]);
    expect(m.map(msg({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: 'x', session_id: SID })))
      .toEqual([{ type: 'turn_started', uuid: 'u-2' }, { type: 'state', state: 'idle' }]);
  });

  it('result: success ends the turn; an error subtype emits error then idle', () => {
    const m = mapper();
    m.map(assistant('m', [{ type: 'text', text: 'x' }]));
    expect(m.map(msg({ type: 'result', subtype: 'success', is_error: false, result: 'x', session_id: SID })))
      .toEqual([{ type: 'state', state: 'idle' }]);
    m.map(assistant('m2', [{ type: 'text', text: 'y' }]));
    expect(m.map(msg({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['boom'], session_id: SID })))
      .toEqual([{ type: 'error', message: 'boom' }, { type: 'state', state: 'idle' }]);
    expect(m.map(msg({ type: 'result', subtype: 'error_max_turns', is_error: true, errors: [], session_id: SID }))[0])
      .toEqual({ type: 'error', message: 'The turn ended with an error (error_max_turns).' });
  });

  it('a replayed user message with a queued uuid starts its turn', () => {
    const m = new LiveMapper();
    m.queued('u-7');
    const events = m.map(msg({
      type: 'user', uuid: 'u-7', isReplay: true, session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: 'hi' },
    }));
    expect(events).toEqual([{ type: 'turn_started', uuid: 'u-7' }, { type: 'state', state: 'running' }]);
  });

  it('unknown message types -> []', () => {
    expect(new LiveMapper().map(msg({ type: 'rate_limit_event', session_id: SID }))).toEqual([]);
    expect(new LiveMapper().map(msg({ type: 'system', subtype: 'hook_started', session_id: SID }))).toEqual([]);
  });
});

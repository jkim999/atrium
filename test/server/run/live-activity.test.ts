import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { outputTokensOf } from '../../../server/brief/stations';
import { LiveMapper } from '../../../server/run/live-map';

const msg = (m: Record<string, unknown>): SDKMessage => m as unknown as SDKMessage;
const stream = (event: Record<string, unknown>, parent: string | null = null): SDKMessage =>
  msg({ type: 'stream_event', uuid: 's', session_id: 'x', parent_tool_use_id: parent, event });
const thought = (delta: number): SDKMessage =>
  msg({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: 0, estimated_tokens_delta: delta, uuid: 'k', session_id: 'x' });

/** The activity the mapper reports for each message, in order. */
function activities(m: LiveMapper, messages: SDKMessage[]) {
  return messages.flatMap((one) => m.map(one)).flatMap((e) => (e.type === 'activity' ? [e.activity] : []));
}

describe('LiveMapper activity', () => {
  it('estimates while Claude thinks, takes the real figure when it comes, and adds messages up', () => {
    const seen = activities(new LiveMapper(), [
      stream({ type: 'message_start', message: { id: 'm1' } }),
      stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }),
      thought(50),
      thought(70),
      stream({ type: 'message_delta', usage: { output_tokens: 200 } }),
      stream({ type: 'message_start', message: { id: 'm2' } }),
      thought(10),
    ]);
    expect(seen).toEqual([
      { thinking: true, outputTokens: 0 }, { thinking: true, outputTokens: 50 }, { thinking: true, outputTokens: 120 },
      { thinking: false, outputTokens: 200 }, { thinking: true, outputTokens: 210 },
    ]);
  });

  it('starts each turn from zero, and ignores subagents and thinking outside a turn', () => {
    const m = new LiveMapper();
    expect(activities(m, [thought(5)])).toEqual([]);
    activities(m, [stream({ type: 'message_start', message: { id: 'm1' } }), stream({ type: 'message_delta', usage: { output_tokens: 90 } })]);
    m.map(msg({ type: 'result', subtype: 'success', is_error: false, uuid: 'r', session_id: 'x' }));
    expect(activities(m, [
      stream({ type: 'message_start', message: { id: 'm2' } }),
      stream({ type: 'message_delta', usage: { output_tokens: 999 } }, 'toolu_1'),
      stream({ type: 'message_delta', usage: { output_tokens: 7 } }),
    ])).toEqual([{ thinking: false, outputTokens: 7 }]);
  });
});

describe('outputTokensOf', () => {
  it('counts a message written as several entries once, and skips entries without usage', () => {
    const entry = (id: string, output_tokens?: number) => ({ type: 'assistant', message: { id, content: [], usage: { output_tokens } } });
    expect(outputTokensOf([entry('a', 100), entry('a', 340), entry('b', 60), entry('c'), { type: 'user', message: { content: 'x' } }])).toBe(400);
  });
});

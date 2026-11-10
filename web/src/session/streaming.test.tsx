import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeDetail, textItem, userItem } from './fixtures';
import { groupItems } from './groups';
import { type Harness, sessionHarness } from './test-harness';

const renders = vi.hoisted(() => ({ canvas: 0, line: 0 }));
vi.mock('../canvas', () => ({
  CanvasPanel: () => {
    renders.canvas += 1;
    return <div data-testid="canvas-panel" />;
  },
}));
vi.mock('../network/Line', () => ({
  Line: () => {
    renders.line += 1;
    return <div data-testid="line" />;
  },
}));

describe('streaming', () => {
  let h: Harness;
  afterEach(() => h.restore());

  it('a streamed delta re-renders the conversation, not the header, the Brief or the canvas', async () => {
    h = sessionHarness(makeDetail(), [userItem('st-2', 'Third prompt'), textItem('m2:t0', 'st-2', 'Working')]);
    await h.show();
    const before = { ...renders };
    for (let i = 0; i < 25; i += 1) {
      h.emit({ type: 'timeline.delta', sessionId: h.detail.entry.id, itemId: 'm2:t0', text: ` word${i}` });
    }
    expect(document.querySelector('.ses-reply')?.textContent).toContain('word24');
    expect(renders.canvas - before.canvas).toBe(0);
    expect(renders.line - before.line).toBe(0);
  });

  it('groups a long conversation into its turns', () => {
    const items = Array.from({ length: 4000 }, (_, i) => (i % 4 === 0
      ? userItem(`u${i}`, `prompt ${i}`)
      : textItem(`t${i}`, `u${i - (i % 4)}`, `reply ${i}`)));
    const groups = groupItems(items);
    expect(groups).toHaveLength(1000);
    expect(groups[999]?.blocks).toHaveLength(4);
    expect(groups[999]?.stationUuid).toBe('u3996');
  });
});

import type { StationMark } from '@shared/schema';
import { Plus } from 'lucide-react';
import { Button } from '../ui/Button';
import { Kbd } from '../ui/Kbd';
import { Line } from './Line';
import { GlyphIcon } from './LineArt';

/* A synthetic line that shows the notation before any real session exists. */
const SAMPLE: StationMark[] = [
  { uuid: 'sample-0', index: 0, outcome: 'done', seen: true, kind: 'prompt' },
  { uuid: 'sample-1', index: 1, outcome: 'done', seen: true, kind: 'prompt' },
  { uuid: 'sample-2', index: 2, outcome: 'done', seen: true, kind: 'command' },
  { uuid: 'sample-3', index: 3, outcome: 'done', seen: true, kind: 'prompt' },
  { uuid: 'sample-4', index: 4, outcome: 'done', seen: false, kind: 'prompt' },
  { uuid: 'sample-5', index: 5, outcome: 'done', seen: false, kind: 'prompt' },
  { uuid: 'sample-6', index: 6, outcome: 'waiting', seen: false, kind: 'prompt' },
];

export type EmptyNetworkProps = { onNew: () => void };

/** First run: say what will appear, teach the notation, offer the one action. */
export function EmptyNetwork({ onNew }: EmptyNetworkProps) {
  return (
    <div className="empty-network" data-testid="empty-network">
      <div className="empty-network__sample" aria-hidden="true" inert>
        <Line marks={SAMPLE} total={SAMPLE.length} attention="needs_you" size="full" />
      </div>
      <h2>No sessions yet</h2>
      <p>
        Sessions you run in Claude Code appear here as lines: one station for each turn, drawn in order.
        Start one in a terminal or here, and it will show up without a refresh.
      </p>
      <ul className="empty-network__legend">
        <li><GlyphIcon glyph="disc" />A finished turn</li>
        <li><GlyphIcon glyph="disc" unseen />Amber: turns you have not seen yet</li>
        <li><GlyphIcon glyph="ring" />Working now</li>
        <li><GlyphIcon glyph="interchange" />Waiting for you</li>
        <li><GlyphIcon glyph="cross" />Stopped on an error</li>
      </ul>
      <Button variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={onNew}>
        New session
        <Kbd>n</Kbd>
      </Button>
    </div>
  );
}

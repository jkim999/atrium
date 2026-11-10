/* Dev-only: the sequence and table renderers fed with fixture specs. Registered at /dev/canvas-kinds. */
import { useState } from 'react';
import { NO_MARKS } from '../canvas/change';
import { sequenceFixture } from '../canvas/fixtures/sequence';
import { tableFixture } from '../canvas/fixtures/table';
import { type AskRequest, Stage } from '../canvas/Stage';
import { makeVisual } from '../canvas/test-visuals';
import type { CanvasTarget } from '@shared/schema';

const MARKS = { added: new Set(['st9', 'r14', 'queue']), changed: new Set(['st4', 'r5']) };

export default function CanvasKinds() {
  const [selected, setSelected] = useState<CanvasTarget | null>(null);
  const [marked, setMarked] = useState(true);
  const [readOnly, setReadOnly] = useState(false);
  const visuals = [
    makeVisual('v_seq', { kind: 'sequence', spec: sequenceFixture }),
    makeVisual('v_tbl', { kind: 'table', spec: tableFixture }),
  ];
  const ask = (r: AskRequest) => setSelected(r.target);
  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: 'var(--ground)', color: 'var(--text)' }}>
      <div style={{ padding: 8, display: 'flex', gap: 16 }}>
        <label><input type="checkbox" checked={marked} onChange={(e) => setMarked(e.target.checked)} /> change marks</label>
        <label><input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} /> read only</label>
        <span data-testid="selected">{selected ? `${selected.kind}:${selected.id}` : 'none'}</span>
      </div>
      {visuals.map((visual) => (
        <div key={visual.id} style={{ display: 'flex', flex: 1, minHeight: 0, borderTop: '1px solid var(--rule)' }}>
          <Stage
            visual={visual} readOnly={readOnly} marks={marked ? MARKS : NO_MARKS} selected={selected}
            onAsk={ask} closeAsk={() => setSelected(null)} onEdit={() => {}} onChoose={async () => true} onApprove={async () => true}
          />
        </div>
      ))}
    </div>
  );
}

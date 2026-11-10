import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { SequenceSpec } from '@shared/schema';
import { type ChangeKind, markFor } from './change';
import { useRoving } from './roving';
import {
  GUTTER, LOOP_H, LOOP_W, type StepLayout, type Wrapped, layoutSequence,
} from './sequence-layout';
import { type RendererProps, isSelected } from './Stage';
import './sequence.css';

type Step = SequenceSpec['steps'][number];
const CHANGE_TEXT: Record<ChangeKind, string> = { added: 'Added in this revision', changed: 'Changed in this revision' };
const R = 4;

/** Width of the scroll container, tracked so the pitch can grow to fill a wide stage. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** The arrow's path, ending at (x, y) with the head pointing along `dir`. */
function Head({ x, y, dir, kind }: { x: number; y: number; dir: 1 | -1; kind: Step['kind'] }) {
  const back = x - dir * 9;
  return kind === 'sync'
    ? <path className="seq__head seq__head--solid" d={`M${x} ${y}L${back} ${y - 5}L${back} ${y + 5}Z`} />
    : <path className="seq__head" d={`M${back} ${y - 5}L${x} ${y}L${back} ${y + 5}`} />;
}

function Arrow({ row }: { row: StepLayout }) {
  const { x1, x2, y, step, self, side } = row;
  if (self) {
    const out = x1 + side * LOOP_W;
    const d = `M${x1} ${y}H${out - side * R}a${R} ${R} 0 0 ${side === 1 ? 1 : 0} ${side * R} ${R}V${y + LOOP_H - R}`
      + `a${R} ${R} 0 0 ${side === 1 ? 1 : 0} ${-side * R} ${R}H${x1 + side * 9}`;
    return (
      <>
        <path className="seq__line" data-loop d={d} />
        <Head x={x1} y={y + LOOP_H} dir={side === 1 ? -1 : 1} kind={step.kind} />
      </>
    );
  }
  const dir = x2 > x1 ? 1 : -1;
  return (
    <>
      <path className="seq__line" d={`M${x1} ${y}H${x2 - dir * 8}`} />
      <Head x={x2} y={y} dir={dir} kind={step.kind} />
    </>
  );
}

function Text({ wrapped, x, y, anchor, className, pitch }: {
  wrapped: Wrapped; x: number; y: number; anchor: 'middle' | 'start' | 'end'; className: string; pitch: number;
}) {
  return (
    <text className={className} x={x} y={y} textAnchor={anchor}>
      {wrapped.lines.map((line, i) => <tspan key={i} x={x} dy={i === 0 ? 0 : pitch}>{line}</tspan>)}
    </text>
  );
}

type StepProps = {
  row: StepLayout; width: number; name: (id: string) => string; readOnly: boolean;
  change?: ChangeKind; selected: boolean; item: object; onOpen: (el: Element) => void;
};

function StepRow({ row, width, name, readOnly, change, selected, item, onOpen }: StepProps) {
  const { step, top, height, y, label, note } = row;
  const full = `Step ${row.index + 1}: ${step.label}, ${name(step.from)} to ${name(step.to)}`;
  const interactive = readOnly ? {} : {
    ...item, role: 'button', 'aria-haspopup': 'dialog' as const, 'aria-label': full,
    onClick: (e: { currentTarget: Element }) => onOpen(e.currentTarget),
    onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(e.currentTarget); }
    },
  };
  const noteY = y + (row.self ? LOOP_H : 0) + 18;
  return (
    <g
      className="seq__step" data-step-id={step.id} data-kind={step.kind} data-self={row.self || undefined}
      data-change={change} data-selected={selected || undefined} data-interactive={!readOnly || undefined} {...interactive}
    >
      <rect className="seq__hit" x={0} y={top} width={width} height={height} />
      <rect className="seq__mark" x={1} y={top + 2} width={width - 2} height={height - 4} rx={R} />
      <text className="seq__num num" x={GUTTER - 14} y={y + 4} textAnchor="end">{row.index + 1}</text>
      {change && <circle className="seq__dot" cx={10} cy={y} r={3} />}
      <Arrow row={row} />
      <Text className="seq__label" wrapped={label} x={row.labelX} y={y - 8 - 14 * (label.lines.length - 1)} anchor={row.anchor} pitch={14} />
      {note && <Text className="seq__note" wrapped={note} x={row.labelX} y={noteY} anchor={row.anchor} pitch={13} />}
      {(label.truncated || note?.truncated) && <title>{step.note ? `${step.label}\n${step.note}` : step.label}</title>}
      {change && <desc>{CHANGE_TEXT[change]}</desc>}
    </g>
  );
}

/** Who calls whom, in order: plates across the top, lifelines, one arrow per step. */
export function SequenceView({ visual, readOnly, marks, selected, onAsk }: RendererProps<'sequence'>) {
  const { spec } = visual;
  const [ref, containerWidth] = useWidth();
  const roving = useRoving<SVGSVGElement>(spec.steps.map((s) => s.id));
  if (spec.participants.length === 0) return <p className="seq__empty">This sequence has no participants yet.</p>;
  const layout = layoutSequence(spec, containerWidth);
  const names = new Map(spec.participants.map((p) => [p.id, p.label]));
  const name = (id: string) => names.get(id) ?? id;
  const open = (step: Step, anchor: Element) => onAsk({
    target: { kind: 'step', id: step.id },
    label: step.label,
    detail: [`${name(step.from)} to ${name(step.to)}`, step.note].filter(Boolean).join('. '),
    kindLabel: 'Step', anchor,
  });
  return (
    <div className="seq" ref={ref} data-readonly={readOnly || undefined}>
      <div className="seq__inner" style={{ width: layout.width }}>
        <ol className="seq__head-row" aria-label="Participants" style={{ paddingLeft: GUTTER }}>
          {spec.participants.map((p) => {
            const change = markFor(marks, p.id);
            return (
              <li key={p.id} className="seq__plate" data-participant-id={p.id} data-change={change} style={{ width: layout.pitch }}>
                <span className="seq__plate-box">
                  <span className="seq__plate-label">{p.label}</span>
                  {change && <><span className="seq__plate-dot" aria-hidden="true" /><span className="visually-hidden">{CHANGE_TEXT[change]}</span></>}
                </span>
              </li>
            );
          })}
        </ol>
        <svg className="seq__svg" width={layout.width} height={layout.height} role="group" aria-label={`Sequence of ${spec.steps.length} steps`} onKeyDown={roving.onKeyDown}>
          {layout.xs.map((x, i) => (
            <line key={spec.participants[i]!.id} className="seq__life" x1={x} x2={x} y1={0} y2={layout.height} />
          ))}
          {layout.rows.map((row) => (
            <StepRow
              key={row.step.id} row={row} width={layout.width} name={name} readOnly={readOnly}
              change={markFor(marks, row.step.id)} selected={isSelected(selected, 'step', row.step.id)}
              item={roving.item(row.step.id)} onOpen={(el) => open(row.step, el)}
            />
          ))}
        </svg>
        {spec.steps.length === 0 && <p className="seq__empty">No steps yet.</p>}
      </div>
    </div>
  );
}

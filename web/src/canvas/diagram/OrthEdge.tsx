import { type Edge, EdgeLabelRenderer, type EdgeProps, Position, getSmoothStepPath } from '@xyflow/react';
import { useState } from 'react';
import type { EdgeKind } from '@shared/schema';
import type { ChangeKind } from '../change';
import { type Point, type Route, roundedPath } from './geometry';

export type OrthData = {
  kind: EdgeKind;
  label?: string;
  change?: ChangeKind;
  /** Drawn in full ink: touches the selected node. */
  active: boolean;
  /** The layout's own route, while both ends are where the layout put them. */
  route?: Route;
};
export type OrthEdgeType = Edge<OrthData, 'orth'>;

export const CORNER_RADIUS = 6;
const HEAD_LENGTH = 8;
const HEAD_HALF = 4;
const TICK_BACK = 6;
const TICK_HALF = 5;

/** Unit vector of travel as the line arrives at its target. */
function arrival(position: Position): { dx: number; dy: number } {
  if (position === Position.Left) return { dx: 1, dy: 0 };
  if (position === Position.Right) return { dx: -1, dy: 0 };
  if (position === Position.Top) return { dx: 0, dy: 1 };
  return { dx: 0, dy: -1 };
}

/** A small filled arrowhead with its tip on the target. */
function arrowHead(x: number, y: number, { dx, dy }: { dx: number; dy: number }): string {
  const bx = x - dx * HEAD_LENGTH;
  const by = y - dy * HEAD_LENGTH;
  return `M${x},${y} L${bx - dy * HEAD_HALF},${by + dx * HEAD_HALF} L${bx + dy * HEAD_HALF},${by - dx * HEAD_HALF} Z`;
}

/** A terminus tick: a short bar across the line just before the target, so direction reads without an arrow. */
function terminusTick(x: number, y: number, { dx, dy }: { dx: number; dy: number }): string {
  const cx = x - dx * TICK_BACK;
  const cy = y - dy * TICK_BACK;
  return `M${cx - dy * TICK_HALF},${cy + dx * TICK_HALF} L${cx + dy * TICK_HALF},${cy - dx * TICK_HALF}`;
}

type Drawn = { path: string; labelX: number; labelY: number; tip: Point; dir: { dx: number; dy: number } };

/** The line along the layout's route: it avoids plates and enters each one at its own point. */
function alongRoute(route: Route, stop: number): Drawn | null {
  const tip = route.points.at(-1);
  const before = route.points.at(-2);
  if (!tip || !before) return null;
  const length = Math.hypot(tip.x - before.x, tip.y - before.y) || 1;
  const dir = { dx: (tip.x - before.x) / length, dy: (tip.y - before.y) / length };
  const end = { x: tip.x - dir.dx * stop, y: tip.y - dir.dy * stop };
  const middle = route.points[Math.floor((route.points.length - 1) / 2)] ?? tip;
  const after = route.points[Math.floor((route.points.length - 1) / 2) + 1] ?? tip;
  const label = route.label ?? { x: (middle.x + after.x) / 2, y: (middle.y + after.y) / 2 };
  return { path: roundedPath([...route.points.slice(0, -1), end], CORNER_RADIUS), labelX: label.x, labelY: label.y, tip, dir };
}

/** The fallback once the owner has moved an end: a smooth-step line between the two plates. */
function betweenHandles(props: EdgeProps<OrthEdgeType>, stop: number): Drawn {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = props;
  const dir = arrival(targetPosition);
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX, sourceY, sourcePosition,
    targetX: targetX - dir.dx * stop, targetY: targetY - dir.dy * stop, targetPosition,
    borderRadius: CORNER_RADIUS,
  });
  return { path, labelX, labelY, tip: { x: targetX, y: targetY }, dir };
}

/**
 * A diagram edge in the app's line grammar: constant weight, 90° bends with a
 * small fixed radius. `call` ends in a filled arrowhead; `data`, `depends`
 * and `event` end in a terminus tick and differ by stroke (solid, dashed,
 * dotted).
 */
export function OrthEdge(props: EdgeProps<OrthEdgeType>) {
  const { id, data, selected } = props;
  const kind = data?.kind ?? 'data';
  const isCall = kind === 'call';
  // The line stops short under an arrowhead so its square end does not show past the tip.
  const stop = isCall ? HEAD_LENGTH / 2 : 0;
  const { path, labelX, labelY, tip, dir } = (data?.route && alongRoute(data.route, stop)) || betweenHandles(props, stop);
  const active = selected || data?.active || undefined;
  // Zoomed far out, labels hide until their line is pointed at or selected.
  const [hover, setHover] = useState(false);
  return (
    <>
      <g
        className="orth-edge" data-edge-id={id} data-kind={kind} data-change={data?.change}
        data-active={active} data-selected={selected || undefined}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      >
        <path className="orth-edge__hit" d={path} />
        {data?.change === 'added' && <path className="orth-edge__casing" d={path} />}
        <path className="orth-edge__line" d={path} />
        {isCall
          ? <path className="orth-edge__head" d={arrowHead(tip.x, tip.y, dir)} />
          : <path className="orth-edge__tick" d={terminusTick(tip.x, tip.y, dir)} />}
        {data?.change === 'changed' && <circle className="orth-edge__dot" cx={labelX + 10} cy={labelY - 10} r={4} />}
      </g>
      {data?.label && (
        <EdgeLabelRenderer>
          <div
            className="orth-edge__label" data-active={active} data-hover={hover || undefined}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {data.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

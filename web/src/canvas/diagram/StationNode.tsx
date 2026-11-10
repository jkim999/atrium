import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import { type KeyboardEvent, useRef } from 'react';
import type { DiagramSpec } from '@shared/schema';
import { MAX_STRING } from '@shared/schema';
import type { ChangeKind } from '../change';
import { NODE_KIND } from '../kinds';

export type StationData = {
  node: DiagramSpec['nodes'][number];
  /** How this revision changed the node, if it did. */
  change?: ChangeKind;
  /** LR diagrams connect left to right; TB top to bottom. */
  horizontal: boolean;
  /** Edit mode: a connection can be dragged from this plate's handle. */
  connectable: boolean;
  renaming: boolean;
  /** Called with the new label, or null when the rename was cancelled or changed nothing. */
  onRename: (label: string | null) => void;
};
export type StationNodeType = Node<StationData, 'station'>;

const CHANGE_TEXT: Record<ChangeKind, string> = {
  added: 'Added in this revision',
  changed: 'Changed in this revision',
};

function RenameField({ label, onRename }: { label: string; onRename: StationData['onRename'] }) {
  const settled = useRef(false);
  const settle = (value: string | null) => {
    if (settled.current) return;
    settled.current = true;
    const next = value?.trim() ?? '';
    onRename(next.length > 0 && next !== label ? next : null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation(); // typing must not reach the diagram's own keys
    if (event.key === 'Enter') settle(event.currentTarget.value);
    if (event.key === 'Escape') settle(null);
  };
  return (
    <input
      className="plate__rename nodrag nopan" aria-label={`Rename ${label}`} defaultValue={label} maxLength={MAX_STRING}
      autoFocus onFocus={(event) => event.currentTarget.select()}
      // A click to place the caret is not a click on the plate.
      onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={onKeyDown} onBlur={(event) => settle(event.currentTarget.value)}
    />
  );
}

/** A diagram node drawn as a plate: kind glyph, then a label of at most two lines. */
export function StationNode({ data, selected }: NodeProps<StationNodeType>) {
  const { node, change, horizontal, connectable, renaming, onRename } = data;
  const { Icon } = NODE_KIND[node.kind];
  return (
    <div
      className="plate" data-node-id={node.id} data-kind={node.kind}
      data-change={change} data-selected={selected || undefined}
    >
      <Handle type="target" position={horizontal ? Position.Left : Position.Top} isConnectable={connectable} />
      <Icon className="plate__glyph" size={16} aria-hidden="true" />
      {renaming
        ? <RenameField label={node.label} onRename={onRename} />
        : <span className="plate__label plate__label--clamp" title={node.label}>{node.label}</span>}
      {change && (
        <>
          <span className="plate__change" aria-hidden="true" />
          <span className="visually-hidden">{CHANGE_TEXT[change]}</span>
        </>
      )}
      <Handle type="source" position={horizontal ? Position.Right : Position.Bottom} isConnectable={connectable} />
    </div>
  );
}

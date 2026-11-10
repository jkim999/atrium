import { Panel } from '@xyflow/react';
import { Plus, Trash2, Undo2 } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { type DiagramSpec, MAX_STRING, type NodeKind, NodeKindSchema } from '@shared/schema';
import { Button } from '../../ui/Button';
import { NODE_KIND } from '../kinds';
import type { Editing } from './useEditing';
import './edit.css';

export type EditToolbarProps = { spec: DiagramSpec; direction: DiagramSpec['direction']; editing: Editing };

/** The label asked for right after two plates are connected. Enter keeps it, Escape or leaving skips it. */
function EdgeLabelField({ name, onDone }: { name: string; onDone: (label: string | null) => void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation(); // typing must not reach the diagram's own keys
    if (event.key === 'Enter') onDone(event.currentTarget.value.trim() || null);
    if (event.key === 'Escape') onDone(null);
  };
  return (
    <input
      className="canvas-input diagram-edit__label nodrag nopan" autoFocus maxLength={MAX_STRING}
      aria-label={`Label for ${name} (optional)`} placeholder="Label (optional), then Enter"
      onKeyDown={onKeyDown} onBlur={() => onDone(null)}
    />
  );
}

/**
 * The edit-mode toolbar on a diagram: add a node, set the picked node's kind,
 * delete what is picked, undo. A refused edit (a schema limit, a duplicate
 * connection) is said here in words instead of being sent and failing.
 */
export function EditToolbar({ spec, direction, editing }: EditToolbarProps) {
  const { picked } = editing;
  const node = picked?.kind === 'node' ? spec.nodes.find((n) => n.id === picked.id) : undefined;
  const edge = editing.labelling ? spec.edges.find((e) => e.id === editing.labelling) : undefined;
  const name = (id: string): string => spec.nodes.find((n) => n.id === id)?.label ?? id;
  const downstream = direction === 'TB' ? 'bottom' : 'right';
  return (
    <Panel position="top-left" className="diagram-edit">
      <div className="diagram-edit__row" role="toolbar" aria-label="Edit diagram">
        <Button size="sm" icon={<Plus size={14} aria-hidden="true" />} onClick={editing.add}>Add node</Button>
        {node && (
          <select
            className="diagram-edit__kind" aria-label={`Kind of ${node.label}`} value={node.kind}
            onChange={(event) => editing.changeKind(event.target.value as NodeKind)}
          >
            {NodeKindSchema.options.map((kind) => <option key={kind} value={kind}>{NODE_KIND[kind].label}</option>)}
          </select>
        )}
        <Button size="sm" variant="quiet" disabled={!picked} icon={<Trash2 size={14} aria-hidden="true" />} onClick={editing.remove}>
          Delete
        </Button>
        <Button size="sm" variant="quiet" disabled={!editing.canUndo} icon={<Undo2 size={14} aria-hidden="true" />} onClick={editing.undo}>
          Undo
        </Button>
      </div>
      {edge && <EdgeLabelField key={edge.id} name={`${name(edge.from)} → ${name(edge.to)}`} onDone={editing.label} />}
      {editing.message
        ? <p className="diagram-edit__message" role="status">{editing.message}</p>
        : !picked && !edge && <p className="diagram-edit__hint">Drag from a plate's {downstream} edge to connect it to another.</p>}
    </Panel>
  );
}

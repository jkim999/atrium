import type { KeyboardEvent } from 'react';
import type { DiagramSpec, EdgeKind } from '@shared/schema';
import type { AnchorRect } from '../../ui/popover-position';
import { NODE_KIND } from '../kinds';
import type { AskRequest } from '../Stage';

export const EDGE_KIND_LABEL: Record<EdgeKind, string> = { data: 'Data', call: 'Call', depends: 'Depends on', event: 'Event' };

type Anchor = Element | AnchorRect;
type Options = {
  spec: DiagramSpec;
  readOnly: boolean;
  onAsk: (request: AskRequest) => void;
  closeAsk: () => void;
  setRenamingId: (id: string | null) => void;
  /** Edit mode: selecting picks the element for editing instead of opening the ask popover. */
  pick?: (target: { kind: 'node' | 'edge'; id: string }) => void;
};

/** How diagram elements open the ask popover and start a rename, by pointer or keyboard. */
export function diagramAsk({ spec, readOnly, onAsk, closeAsk, setRenamingId, pick }: Options) {
  const askNode = (id: string, anchor: Anchor): void => {
    if (pick) return pick({ kind: 'node', id });
    const node = spec.nodes.find((n) => n.id === id);
    if (!node) return;
    onAsk({
      target: { kind: 'node', id }, label: node.label, detail: node.detail, kindLabel: NODE_KIND[node.kind].label, anchor,
      actions: [{ label: 'Rename', run: () => setRenamingId(id) }],
    });
  };
  const askEdge = (id: string, anchor: Anchor): void => {
    if (pick) return pick({ kind: 'edge', id });
    const edge = spec.edges.find((e) => e.id === id);
    if (!edge) return;
    const name = (nodeId: string): string => spec.nodes.find((n) => n.id === nodeId)?.label ?? nodeId;
    onAsk({
      target: { kind: 'edge', id }, label: `${name(edge.from)} → ${name(edge.to)}`, detail: edge.label,
      kindLabel: EDGE_KIND_LABEL[edge.kind], anchor,
    });
  };
  const startRename = (id: string): void => {
    if (readOnly) return;
    closeAsk();
    setRenamingId(id);
  };
  /* React Flow's own keys only select; Enter opens the same popover a click does, F2 renames. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const element = event.target;
    if (!(element instanceof Element) || !element.matches('.react-flow__node, .react-flow__edge')) return;
    const id = element.getAttribute('data-id');
    if (!id) return;
    const isNode = element.matches('.react-flow__node');
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      (isNode ? askNode : askEdge)(id, element);
    }
    if (event.key === 'F2' && isNode) {
      event.preventDefault(); // the node's rename, not the session's
      startRename(id);
    }
  };
  return { askNode, askEdge, startRename, onKeyDown };
}

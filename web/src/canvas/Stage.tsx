import type { ComponentType } from 'react';
import type { CanvasTarget, Positions, Visual, VisualKind, VisualSpec } from '@shared/schema';
import type { AnchorRect } from '../ui/popover-position';
import type { ChangeMarks } from './change';
import { DiagramView } from './diagram/DiagramView';
import { OptionsView } from './OptionsView';
import { PlanView } from './PlanView';
import { SequenceView } from './SequenceView';
import { TableView } from './TableView';
import { Unreadable } from './Unreadable';

/** What a renderer hands over when the owner selects one of its elements. */
export type AskRequest = {
  target: CanvasTarget;
  /** The element's name, shown as the popover's heading. */
  label: string;
  detail?: string;
  /** A short kind word shown beside the label ("Store", "Step"). */
  kindLabel?: string;
  /** Where the popover attaches: the element itself, or a viewport rectangle. */
  anchor: Element | AnchorRect;
  /** Extra actions for this element, shown under the ask field when the canvas is editable. */
  actions?: { label: string; run: () => void }[];
};

/** The whole contract between the stage and one kind's renderer. */
export type RendererProps<K extends VisualKind = VisualKind> = {
  visual: Extract<Visual, { kind: K }>;
  /** No ask, edit or choose: render the picture only. */
  readOnly: boolean;
  /** Edit mode is on (kinds with structural editing only; the toggle is in the title strip). */
  editing?: boolean;
  /** Elements to mark as added or changed in this revision. */
  marks: ChangeMarks;
  /** The element the ask popover is open on, so the renderer can show it as selected. */
  selected: CanvasTarget | null;
  /** Open the ask popover on an element. */
  onAsk: (request: AskRequest) => void;
  closeAsk: () => void;
  /** Apply an owner edit (a whole next spec, optionally with node positions). */
  onEdit: (nextSpec: VisualSpec, positions?: Positions) => void;
  onChoose: (optionId: string, note?: string) => Promise<boolean>;
  onApprove: (note?: string) => Promise<boolean>;
};

/** One renderer per kind. A kind without an entry shows a notice instead of a blank stage. */
const RENDERERS: { [K in VisualKind]?: ComponentType<RendererProps<K>> } = {
  diagram: DiagramView,
  plan: PlanView,
  options: OptionsView,
  sequence: SequenceView,
  table: TableView,
};

export function isSelected(selected: CanvasTarget | null, kind: CanvasTarget['kind'], id: string): boolean {
  return selected?.kind === kind && selected.id === id;
}

export function Stage(props: RendererProps) {
  const { visual } = props;
  const Renderer = RENDERERS[visual.kind] as ComponentType<RendererProps> | undefined;
  return (
    <div className="stage" data-kind={visual.kind} data-visual-id={visual.id} data-revision={visual.revision}>
      {Renderer
        ? <Renderer key={visual.id} {...props} />
        : <Unreadable reason="This kind arrives in a later build" raw={JSON.stringify(visual.spec, null, 2)} />}
    </div>
  );
}

import { type ComponentType, useEffect, useState } from 'react';
import type { CanvasTarget, Positions, Visual, VisualKind, VisualSpec } from '@shared/schema';
import { arrivedWithin } from '../state/canvas';
import { motionAllowed } from '../ui/motion';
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
  /** Plans: the owner approved the plan exactly as it stands. */
  approved?: boolean;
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

type Fresh = 'new' | 'revised' | undefined;
/** A version counts as just arrived for this long after Claude sent it. */
const FRESH_WINDOW_MS = 1500;
/** How long the stage stays marked, which bounds the entrances the stylesheet plays. */
const FRESH_HOLD_MS = 600;

const freshness = (visual: Visual, known: boolean): Fresh =>
  (motionAllowed() && arrivedWithin(visual.id, FRESH_WINDOW_MS) ? (known ? 'revised' : 'new') : undefined);

/**
 * Marks the stage for a moment when the version on it has just come from
 * Claude: `new` for a drawing seen for the first time, `revised` for a new
 * revision of the one already showing. The stylesheet brings a new drawing in
 * whole and, in a revision, the elements that were added. A visual the owner
 * merely switches to is not marked: it is simply there.
 */
function useFresh(visual: Visual): Fresh {
  const version = `${visual.id}@${visual.revision}`;
  const [seen, setSeen] = useState(version);
  const [fresh, setFresh] = useState<Fresh>(() => freshness(visual, false));
  if (seen !== version) {
    setSeen(version);
    setFresh(freshness(visual, seen.startsWith(`${visual.id}@`)));
  }
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(undefined), FRESH_HOLD_MS);
    return () => clearTimeout(timer);
  }, [fresh, version]);
  return fresh;
}

export function Stage(props: RendererProps) {
  const { visual } = props;
  const fresh = useFresh(visual);
  const Renderer = RENDERERS[visual.kind] as ComponentType<RendererProps> | undefined;
  return (
    <div className="stage" data-kind={visual.kind} data-visual-id={visual.id} data-revision={visual.revision} data-fresh={fresh}>
      {Renderer
        ? <Renderer key={visual.id} {...props} />
        : <Unreadable reason="This kind arrives in a later build" raw={JSON.stringify(visual.spec, null, 2)} />}
    </div>
  );
}

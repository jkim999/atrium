import { MessageSquare, Pencil } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { diffSpec } from '@shared/canvas-diff';
import type { Visual } from '@shared/schema';
import type { CanvasActions } from '../state/canvas';
import { Button } from '../ui/Button';
import { AskPopover } from './AskPopover';
import { ChangeNote } from './ChangeNote';
import { NO_MARKS, activeChange } from './change';
import { EditBar } from './EditBar';
import { VISUAL_KIND } from './kinds';
import { type AskRequest, Stage } from './Stage';

export type VisualFrameProps = {
  visual: Visual;
  readOnly: boolean;
  /** How many owner edits Claude has not been sent. */
  pending: number;
  /** The revision whose change note the owner dismissed, if any. */
  dismissedRevision: number | undefined;
  /** The revision of this plan the owner approved, if they have. */
  approvedRevision?: number;
  canvas: CanvasActions;
  /** The confirmation or error line, laid over the stage's corner so the picture does not jump. */
  notice?: ReactNode;
};

type TitleStripProps = {
  visual: Visual;
  onAsk?: (anchor: Element) => void;
  /** Present for kinds that can be restructured: edit mode and its toggle. */
  edit?: { on: boolean; toggle: () => void };
};

/** Kind, revision and who made the latest revision: nothing changes without the revision moving. */
function TitleStrip({ visual, onAsk, edit }: TitleStripProps) {
  return (
    <header className="title-strip">
      {/* The selected tab directly above already shows the title; here it is kept for the outline only. */}
      <h2 className="visually-hidden">{visual.title}</h2>
      <p className="title-strip__meta">
        <span>{VISUAL_KIND[visual.kind].label}</span>
        <span className="num" data-revision={visual.revision}>revision {visual.revision}</span>
        <span>{visual.origin === 'agent' ? 'by Claude' : 'edited by you'}</span>
      </p>
      <div className="title-strip__actions">
        {edit && (
          <Button size="sm" variant="quiet" aria-pressed={edit.on} icon={<Pencil size={14} aria-hidden="true" />} onClick={edit.toggle}>
            Edit
          </Button>
        )}
        {onAsk && (
          <Button
            size="sm" variant="quiet" aria-haspopup="dialog"
            icon={<MessageSquare size={14} aria-hidden="true" />}
            onClick={(event) => onAsk(event.currentTarget)}
          >
            Ask about this
          </Button>
        )}
      </div>
    </header>
  );
}

/**
 * Edit mode for kinds that can be restructured (diagrams the owner may edit),
 * or null. It is off by default and belongs to the visual being shown.
 */
function useEditMode(visual: Visual, readOnly: boolean, closeAsk: () => void): { on: boolean; toggle: () => void } | null {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(false), [visual.id]);
  if (visual.kind !== 'diagram' || readOnly) return null;
  const toggle = () => {
    closeAsk(); // in edit mode a click picks an element instead of asking about it
    setOn(!on);
  };
  return { on, toggle };
}

/**
 * One visual on the stage with everything that frames it: the title strip
 * (title, revision, who made the latest revision), the change note, the ask
 * popover and the unsent-edits bar.
 */
export function VisualFrame({ visual, readOnly, pending, dismissedRevision, approvedRevision, canvas, notice }: VisualFrameProps) {
  const [ask, setAsk] = useState<AskRequest | null>(null);
  const closeAsk = useCallback(() => setAsk(null), []);
  useEffect(() => setAsk(null), [visual.id]);
  const edit = useEditMode(visual, readOnly, closeAsk);

  const change = useMemo(() => activeChange(visual, dismissedRevision), [visual, dismissedRevision]);
  const unsent = useMemo(() => (pending > 0 ? diffSpec(visual.kind, visual.agentSpec, visual.spec) : []), [pending, visual]);
  const askAboutVisual = (anchor: Element) =>
    setAsk({ target: { kind: 'visual' }, label: visual.title, kindLabel: VISUAL_KIND[visual.kind].label, anchor });

  return (
    <>
      <TitleStrip visual={visual} onAsk={readOnly ? undefined : askAboutVisual} edit={edit ?? undefined} />
      {change && (
        <ChangeNote revision={visual.revision} change={change} onDismiss={() => canvas.dismissChange(visual.id)} />
      )}
      <div className="stage-wrap">
        {notice}
        <Stage
          visual={visual}
          readOnly={readOnly}
          editing={edit?.on ?? false}
          marks={change?.marks ?? NO_MARKS}
          selected={ask?.target ?? null}
          approved={approvedRevision === visual.revision && pending === 0}
          onAsk={setAsk}
          closeAsk={closeAsk}
          onEdit={(nextSpec, positions) => void canvas.editSpec(visual.id, nextSpec, positions)}
          onChoose={(optionId, note) => canvas.choose(visual.id, optionId, note)}
          onApprove={(note) => canvas.approvePlan(visual.id, note)}
        />
      </div>
      <AskPopover
        request={ask}
        readOnly={readOnly}
        onSubmit={(request, text) => canvas.ask(visual.id, request.target, text)}
        onClose={closeAsk}
      />
      {pending > 0 && !readOnly && (
        <EditBar
          count={pending}
          sentences={unsent}
          onSend={() => canvas.sendEdits(visual.id)}
          onDiscard={() => canvas.discardEdits(visual.id)}
        />
      )}
    </>
  );
}

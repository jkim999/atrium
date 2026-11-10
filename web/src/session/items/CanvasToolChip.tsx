import type { VisualKind } from '@shared/schema';
import { ArrowRightLeft, ArrowUpRight, Columns3, Eye, ListChecks, type LucideIcon, Shapes, Table2, Workflow } from 'lucide-react';
import { useCanvas } from '../../state/canvas';
import { Stamp } from '../Stamp';
import type { ToolCall } from '../groups';
import { useSessionLinks } from '../links';
import { Notice } from './Notice';
import { readCanvasTool } from './canvas-tool';

export type CanvasToolChipProps = { item: ToolCall };

const KIND_ICON: Record<VisualKind, LucideIcon> = {
  diagram: Workflow, plan: ListChecks, options: Columns3, sequence: ArrowRightLeft, table: Table2,
};
const ERROR_MAX = 240;

function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > ERROR_MAX ? `${line.slice(0, ERROR_MAX - 1)}…` : line;
}

/**
 * Claude drawing on, updating or reading the canvas: said in words, with the
 * visual's title, and a way to go and look at it. A failed call is a quiet
 * error line carrying the tool's own explanation.
 */
export function CanvasToolChip({ item }: CanvasToolChipProps) {
  const links = useSessionLinks();
  const canvas = useCanvas(links.sessionId ?? '');
  const info = readCanvasTool(item);
  const known = (info.visualId !== null ? canvas.visuals[info.visualId] : undefined)
    ?? Object.values(canvas.visuals).find((visual) => visual.title === info.title);
  const title = info.title ?? known?.title ?? null;

  if (item.status === 'error') {
    const why = clip(item.result ?? '');
    return <Notice level="error" text={`${info.phrase}${title ? ` “${title}”` : ''}${why ? `: ${why}` : '.'}`} />;
  }
  const kind = info.kind ?? known?.kind;
  const Icon = info.action === 'read' ? Eye : kind ? KIND_ICON[kind] : Shapes;
  return (
    <button
      type="button"
      className="ses-drew"
      data-status={item.status}
      title="Show on the canvas"
      onClick={() => links.showVisual({ id: known?.id ?? info.visualId, title })}
    >
      <Icon className="ses-drew__icon" size={14} aria-hidden="true" />
      <Stamp as="span" className="ses-drew__text" parts={title ? [info.phrase, title] : [info.phrase]} />
      <ArrowUpRight className="ses-drew__go" size={12} aria-hidden="true" />
    </button>
  );
}

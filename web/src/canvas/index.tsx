import type { SessionEntry, Visual } from '@shared/schema';

export type CanvasPanelProps = {
  sessionId: string;
  entry: SessionEntry;
  visuals: Visual[];
  unreadableVisuals: { id: string; raw: string }[];
  onSend: (text: string) => void;
  onFork: () => void;
};

/** Skeleton: the seam the Session view imports. The real panel replaces this body. */
export function CanvasPanel(props: CanvasPanelProps) {
  return <section className="canvas" aria-label="Canvas" data-session={props.sessionId} />;
}

import { GitFork, ListChecks, type LucideIcon, Workflow } from 'lucide-react';
import { Button } from '../ui/Button';

export const STARTERS: { text: string; label: string; Icon: LucideIcon }[] = [
  { text: "Map this project's architecture on the canvas.", label: "Map this project's architecture", Icon: Workflow },
  { text: "Show on the canvas how data flows through what we're working on.", label: "Show how data flows through what we're working on", Icon: Workflow },
  { text: 'Lay out the plan as steps on the canvas.', label: 'Lay out the plan as steps', Icon: ListChecks },
];

export type EmptyCanvasProps = { readOnly: boolean; onSend: (text: string) => void; onFork: () => void };

/** The canvas before Claude has drawn anything: what it is for, and three ways to start. */
export function EmptyCanvas({ readOnly, onSend, onFork }: EmptyCanvasProps) {
  if (readOnly) {
    return (
      <div className="empty-canvas">
        <p className="empty-canvas__lead">The canvas is available for sessions running in Atrium</p>
        <p className="empty-canvas__body">
          A fork continues this conversation in Atrium and leaves the original where it is.
        </p>
        <Button icon={<GitFork size={14} aria-hidden="true" />} onClick={onFork}>Continue as a fork</Button>
      </div>
    );
  }
  return (
    <div className="empty-canvas">
      <p className="empty-canvas__lead">
        Claude draws diagrams, plans and option comparisons here. Select any part to ask about it, or edit it and send your changes back.
      </p>
      <ul className="empty-canvas__starters" aria-label="Ask Claude to draw">
        {STARTERS.map(({ text, label, Icon }) => (
          <li key={text}>
            <button type="button" className="starter" onClick={() => onSend(text)}>
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

import { Shapes } from 'lucide-react';
import { parseCanvasMessage } from './canvas-message';

export type CanvasChipProps = {
  /** The raw `[canvas] …` message. */
  text: string;
  pending?: boolean;
};

/** An owner action on a visual, shown as what they did rather than the message Claude received. */
export function CanvasChip({ text, pending = false }: CanvasChipProps) {
  const message = parseCanvasMessage(text);
  return (
    <div className="chip" data-pending={pending || undefined} title={text}>
      <Shapes className="chip__icon" size={14} aria-hidden="true" />
      <p className="chip__where">
        <span className="chip__verb">{message.verb}</span>
        {message.title && <span className="chip__title">{message.title}</span>}
        {message.target && <span className="chip__target">{message.target}</span>}
      </p>
      <p className="chip__sentence">{message.sentence}</p>
    </div>
  );
}

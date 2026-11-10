import { Shapes } from 'lucide-react';
import { Stamp } from '../Stamp';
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
    <div className="ses-chip" data-pending={pending || undefined} title={text}>
      <Shapes className="ses-chip__icon" size={14} aria-hidden="true" />
      <Stamp className="ses-chip__where" parts={[message.verb, message.title, message.target].filter((part) => part !== null)} />
      <p className="ses-chip__sentence">{message.sentence}</p>
    </div>
  );
}

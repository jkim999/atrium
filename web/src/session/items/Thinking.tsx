import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';

export type ThinkingProps = { text: string };

/** Reasoning stays out of the way: one quiet line that opens on request. */
export function Thinking({ text }: ThinkingProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="thinking" data-open={open || undefined}>
      <button type="button" className="disclosure" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <ChevronRight className="disclosure__chevron" size={12} aria-hidden="true" />
        Thought for a moment
      </button>
      {open && <p id={bodyId} className="thinking__text">{text}</p>}
    </div>
  );
}

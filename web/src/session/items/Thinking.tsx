import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';

export type ThinkingProps = {
  /** One or more consecutive thinking entries, shown as one. */
  texts: string[];
};

/** Reasoning stays out of the way: one quiet line that opens on request. */
export function Thinking({ texts }: ThinkingProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="ses-thinking" data-open={open || undefined}>
      <button type="button" className="ses-disclosure" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <ChevronRight className="ses-disclosure__chevron" size={12} aria-hidden="true" />
        Thought for a moment
      </button>
      {open && <p id={bodyId} className="ses-thinking__text">{texts.join('\n\n')}</p>}
    </div>
  );
}

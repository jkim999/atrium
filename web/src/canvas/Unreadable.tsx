import { TriangleAlert } from 'lucide-react';

export type UnreadableProps = {
  /** One line on why nothing is drawn. */
  reason: string;
  /** The stored data, shown as text. */
  raw: string;
};

/** Stands in for a visual that cannot be drawn. Never a blank stage: the stored data stays readable. */
export function Unreadable({ reason, raw }: UnreadableProps) {
  return (
    <div className="unreadable">
      <p className="unreadable__reason">
        <TriangleAlert size={16} aria-hidden="true" />
        {reason}
      </p>
      <details className="unreadable__raw" open>
        <summary>Stored data</summary>
        <pre tabIndex={0}>{raw}</pre>
      </details>
    </div>
  );
}

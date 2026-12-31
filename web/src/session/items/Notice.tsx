import { CircleAlert } from 'lucide-react';

export type NoticeProps = { level: 'info' | 'error'; text: string };

/**
 * Something the transcript records that is neither side speaking: a compaction, an API error,
 * what a command printed. Printed output of several lines keeps its lines and its columns.
 */
export function Notice({ level, text }: NoticeProps) {
  if (level === 'info' && text.includes('\n')) {
    // Focusable so a long output can be scrolled from the keyboard.
    return <pre className="ses-notice__output" role="group" tabIndex={0} aria-label="Command output">{text}</pre>;
  }
  return (
    <p className="ses-notice" data-level={level}>
      {level === 'error' && <CircleAlert size={14} aria-hidden="true" />}
      {level === 'error' && <span className="visually-hidden">Error: </span>}
      <span>{text}</span>
    </p>
  );
}

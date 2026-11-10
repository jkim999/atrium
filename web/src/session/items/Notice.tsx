import { CircleAlert } from 'lucide-react';

export type NoticeProps = { level: 'info' | 'error'; text: string };

/** Something the transcript records that is neither side speaking: a compaction, an API error. */
export function Notice({ level, text }: NoticeProps) {
  return (
    <p className="ses-notice" data-level={level}>
      {level === 'error' && <CircleAlert size={14} aria-hidden="true" />}
      {level === 'error' && <span className="visually-hidden">Error: </span>}
      <span>{text}</span>
    </p>
  );
}

/** Relative ages for the title block: "now", "5m", "3h", "2d", then a short date. */
import { ageTicker, useNow } from './ticker';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function formatAge(at: number, now: number): string {
  const elapsed = Math.max(0, now - at);
  if (elapsed < MINUTE) return 'now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)}d`;
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export type AgeProps = { at: number; className?: string };

/** One of these re-renders per shared 30-second tick; nothing above it does. */
export function Age({ at, className }: AgeProps) {
  const now = useNow(ageTicker);
  const date = new Date(at);
  return (
    <time className={className} dateTime={date.toISOString()} title={date.toLocaleString()}>
      {formatAge(at, now)}
    </time>
  );
}

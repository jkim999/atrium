import type { ReactNode } from 'react';

/** Standing sentences quote commands in backticks ("Wants to run `…`"); set those as code. */
export function withCode(text: string): ReactNode[] {
  return text.split('`').map((part, i) => (i % 2 === 1 && part !== '' ? <code key={i}>{part}</code> : part));
}

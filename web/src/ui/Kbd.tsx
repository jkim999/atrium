import type { ReactNode } from 'react';
import './ui.css';

export type KbdProps = {
  /** One key or chord, e.g. `⌘K`, `Esc`, `j`. */
  children: ReactNode;
};

export function Kbd({ children }: KbdProps) {
  return <kbd className="kbd">{children}</kbd>;
}

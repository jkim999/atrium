import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import './ui.css';

export type BannerTone = 'info' | 'warn' | 'error';

export type BannerProps = {
  /** info (default) and warn are polite status messages; error is an alert. */
  tone?: BannerTone;
  /** The message: what happened and what still works. */
  children: ReactNode;
  /** One recovery action, named by what it does. */
  action?: { label: string; onClick: () => void; loading?: boolean };
};

const ICONS = { info: Info, warn: TriangleAlert, error: CircleAlert } as const;

/** A persistent full-width bar. It sits in the layout; it never overlays content. */
export function Banner({ tone = 'info', children, action }: BannerProps) {
  const Icon = ICONS[tone];
  return (
    <div className="banner" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon className="banner__icon" size={16} aria-hidden="true" />
      <p className="banner__text">{children}</p>
      {action && (
        <Button size="sm" onClick={action.onClick} loading={action.loading}>
          {action.label}
        </Button>
      )}
    </div>
  );
}

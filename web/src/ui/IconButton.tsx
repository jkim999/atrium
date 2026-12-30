import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Spinner } from './Button';
import { cx } from './cx';
import './ui.css';

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-label' | 'title'> & {
  /** Required: the accessible name, also shown as the native tooltip. */
  label: string;
  /** The key that does the same, shown in the tooltip only. */
  hint?: string;
  /** quiet (default): no border until hover. outline: hairline. solid: raised ground. primary: the one main action. */
  variant?: 'quiet' | 'outline' | 'solid' | 'primary';
  /** Shows a spinner in place of the icon and ignores clicks; stays focusable. */
  loading?: boolean;
  /** sm 24px, md 28px (default). */
  size?: 'sm' | 'md';
  /** For toggles: sets aria-pressed and the pressed look. Leave undefined for plain actions. */
  pressed?: boolean;
  /** The icon: one lucide icon at 14px (sm) or 16px (md). */
  children: ReactNode;
};

export function IconButton({
  label, hint, variant = 'quiet', size = 'md', pressed, loading = false, className, children, onClick,
  'aria-disabled': unavailable, ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      className={cx('btn', 'btn--icon', className)}
      data-variant={variant}
      data-size={size}
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={loading || unavailable || undefined}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      title={hint === undefined ? label : `${label} (${hint})`}
      onClick={loading ? undefined : onClick}
    >
      {loading ? <Spinner /> : children}
    </button>
  );
}

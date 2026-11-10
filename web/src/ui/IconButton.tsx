import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';
import './ui.css';

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-label' | 'title'> & {
  /** Required: the accessible name, also shown as the native tooltip. */
  label: string;
  /** quiet (default): no border until hover. outline: hairline. */
  variant?: 'quiet' | 'outline';
  /** sm 24px, md 32px (default). */
  size?: 'sm' | 'md';
  /** For toggles: sets aria-pressed and the pressed look. Leave undefined for plain actions. */
  pressed?: boolean;
  /** The icon: one lucide icon at 14px (sm) or 16px (md). */
  children: ReactNode;
};

export function IconButton({
  label, variant = 'quiet', size = 'md', pressed, className, children, ...rest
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
      title={label}
    >
      {children}
    </button>
  );
}

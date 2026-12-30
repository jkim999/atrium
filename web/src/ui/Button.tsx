import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { cx } from './cx';
import './ui.css';

export type ButtonVariant = 'primary' | 'quiet' | 'outline';
export type ButtonSize = 'sm' | 'md';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  /** primary: amber ground, one per view. outline: hairline (default). quiet: text only until hover. */
  variant?: ButtonVariant;
  /** sm 24px, md 28px (default). */
  size?: ButtonSize;
  /** Shows a spinner over the label, keeps the width, ignores clicks, stays focusable. */
  loading?: boolean;
  /** Leading icon (a 14–16px lucide icon). */
  icon?: ReactNode;
  type?: 'button' | 'submit' | 'reset';
};

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

export function Button({
  variant = 'outline', size = 'md', loading = false, icon, type = 'button',
  className, children, onClick, disabled, 'aria-disabled': unavailable, ...rest
}: ButtonProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  return (
    <button
      {...rest}
      type={type}
      className={cx('btn', className)}
      data-variant={variant}
      data-size={size}
      data-loading={loading || undefined}
      disabled={disabled}
      // Unavailable but still focusable, so its label can say why (DESIGN.md, Layout and chrome).
      aria-disabled={loading || unavailable || undefined}
      aria-busy={loading || undefined}
      onClick={handleClick}
    >
      <span className="btn__content">
        {icon}
        {children}
      </span>
      {loading && <Spinner />}
    </button>
  );
}

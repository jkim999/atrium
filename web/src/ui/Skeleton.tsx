import type { CSSProperties } from 'react';
import { cx } from './cx';
import './ui.css';

export type SkeletonProps = {
  /** CSS width; numbers are px. Default 100%. */
  width?: number | string;
  /** CSS height; numbers are px. Default 1em (one line of the surrounding text). */
  height?: number | string;
  className?: string;
};

/** A quiet placeholder block for loading rows and lines. Never a centred spinner. */
export function Skeleton({ width = '100%', height = '1em', className }: SkeletonProps) {
  const style: CSSProperties = {
    width: typeof width === 'number' ? `${width}px` : width,
    height: typeof height === 'number' ? `${height}px` : height,
  };
  return <span className={cx('skeleton', className)} style={style} aria-hidden="true" />;
}

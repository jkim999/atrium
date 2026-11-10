import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Rail } from './Rail';

export type SessionPendingProps = {
  /** From the index, when it already knows this session. */
  title?: string;
  /** Set when loading failed; otherwise the session is still loading. */
  error: string | null;
  onRetry: () => void;
};

function Bones({ widths }: { widths: Array<[string, number]> }) {
  return (
    <div className="ses-skeleton">
      {widths.map(([width, height], index) => (
        // The rows are fixed placeholders; their order never changes.
        <Skeleton key={`${index}:${width}`} width={width} height={height} />
      ))}
    </div>
  );
}

/**
 * The view before its data: the same frame and title block either way, so the
 * title stays put while skeletons give way to the session or to the reason it
 * could not be loaded.
 */
export function SessionPending({ title, error, onRetry }: SessionPendingProps) {
  const loading = error === null;
  return (
    <div className="ses" data-panel={loading ? 'open' : 'collapsed'}>
      <Rail />
      <div className="ses-head">
        <Link className="ses-head__home" to="/" aria-label="Back to the Network">
          <ArrowLeft size={16} aria-hidden="true" />
        </Link>
        <div className="ses-title-block">
          {title ? <h1 className="ses-title-block__name truncate">{title}</h1> : <Skeleton width={180} height={18} />}
          {loading && <Skeleton width={220} height={10} />}
        </div>
        <div className="ses-head__line">{loading && <Skeleton height={2} />}</div>
      </div>
      {loading ? (
        <>
          <div className="ses__main" role="status" aria-label="Loading session">
            <Bones widths={[['72%', 32], ['100%', 14], ['88%', 14], ['64%', 32], ['94%', 14], ['80%', 14]]} />
          </div>
          <div className="ses-panel">
            <Bones widths={[['55%', 18], ['100%', 14], ['80%', 14], ['40%', 10], ['70%', 14]]} />
          </div>
        </>
      ) : (
        <div className="ses__main ses__failed" role="alert">
          <h2>This session could not be loaded</h2>
          <p>{error} The session itself is untouched.</p>
          <div className="ses-actions">
            <Button variant="primary" onClick={onRetry}>Try again</Button>
            <Link to="/">Back to the Network</Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** The transcript file is gone (deleted or moved): say so, and give the way back. */
export function SessionMissing() {
  return (
    <div className="notice-page">
      <h1>This session's transcript is gone</h1>
      <p>
        Atrium reads sessions from Claude Code's own files, and this one's file was removed or moved.
        Nothing else was changed.
      </p>
      <Link to="/">Back to the Network</Link>
    </div>
  );
}

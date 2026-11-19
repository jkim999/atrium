import type { BuildView, Review } from '@shared/schema';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { ago, plural, useNow } from '../session/format';
import { cancelReview, useBuilds } from '../state/builds';
import { Button } from '../ui/Button';
import { DUR, EASE_OUT, keyboardInitiated, play } from '../ui/motion';
import { Findings } from './Findings';
import { REVIEWER_NAMES, ReviewStart } from './ReviewStart';
import './review.css';

const VERDICTS = { approve: 'Approved', changes: 'Changes requested' } as const;

const by = (review: Review): string => {
  const model = review.model === '' || review.model === 'default' ? '' : ` · ${review.model}`;
  return `${REVIEWER_NAMES[review.reviewer]}${model}`;
};

/** m:ss since `from`, ticking once a second while shown. */
function useElapsed(from: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A review in progress, in the form of a running turn: who, what they are on, how long. No bar: the end is not known. */
function Running({ build, review }: { build: BuildView; review: Review }) {
  const activity = useBuilds((state) => state.activity[build.id]);
  const elapsed = useElapsed(review.startedAt);
  const [error, setError] = useState<string | null>(null);
  const doing = activity?.reviewId === review.id ? activity.text : 'starting';
  return (
    <div className="review-running" data-review-running="">
      <span className="review-running__ring" aria-hidden="true" />
      <p className="review-running__text">
        <span>{REVIEWER_NAMES[review.reviewer]}</span>
        <code className="truncate">{doing}</code>
        <span className="num">{elapsed}</span>
      </p>
      <Button size="sm" onClick={() => void cancelReview(build.id, review.id).catch((cause: unknown) => setError(errorMessage(cause)))}>Cancel</Button>
      {error && <p className="build__error" role="alert">{error}</p>}
    </div>
  );
}

function roundLine(review: Review): string {
  const fixed = review.findings.filter((f) => f.state === 'fixed').length;
  const found = review.findings.length - fixed;
  const outcome = review.status === 'done'
    ? `${plural(found, 'finding')}${fixed > 0 ? `, ${fixed} earlier fixed` : ''}`
    : review.status === 'cancelled' ? 'cancelled' : 'did not finish';
  return `Round ${review.round} · ${REVIEWER_NAMES[review.reviewer]} · ${outcome}`;
}

/**
 * The Review section of the Build tab (spec §5.5): nothing reviewed, running, failed, findings,
 * outdated, earlier rounds. One primary action at a time.
 */
export function ReviewSection({ build }: { build: BuildView }) {
  const now = useNow();
  const running = build.reviews.find((r) => r.status === 'running') ?? null;
  const latest = build.reviews.at(-1) ?? null;
  const done = build.reviews.findLast((r) => r.status === 'done') ?? null;
  const earlier = build.reviews.filter((r) => r !== done && r !== running && r.status === 'done');
  const open = done?.findings.filter((f) => f.state === 'open').length ?? 0;
  const stopped = running === null && latest !== null && (latest.status === 'failed' || latest.status === 'cancelled') ? latest : null;

  // A review that finishes while the owner is looking: say so, and let its findings rise in once.
  const body = useRef<HTMLDivElement>(null);
  const wasRunning = useRef(running?.id ?? null);
  const [announcement, setAnnouncement] = useState('');
  useLayoutEffect(() => {
    const finished = wasRunning.current !== null && running === null && done?.id === wasRunning.current;
    wasRunning.current = running?.id ?? null;
    if (!finished || done === null) return;
    setAnnouncement(`Review finished: ${plural(open, 'finding')}.`);
    if (!keyboardInitiated()) {
      play(body.current, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: DUR.base, easing: EASE_OUT });
    }
  }, [running, done, open]);

  const outdated = done?.outdated === true;
  return (
    <section className="review" aria-label="Review">
      <h3 className="build__heading">Review</h3>
      <p className="visually-hidden" role="status">{announcement}</p>
      {done === null && running === null && (
        <p className="review__teach">A second model reads the diff against the spec and plan, and you choose which findings go back.</p>
      )}
      {stopped !== null && (
        <p className="review__stopped" data-review-stopped="">
          {stopped.status === 'cancelled' ? 'The last review was cancelled.' : (stopped.error ?? 'The last review did not finish.')}
        </p>
      )}
      {running !== null && <Running build={build} review={running} />}
      {done !== null && (
        <div ref={body} className="review__body" data-review={done.id}>
          <p className="review__by">
            <span>{by(done)}</span>
            <span>{done.verdict === undefined ? '' : VERDICTS[done.verdict]}</span>
            {done.endedAt !== undefined && <span className="num">{ago(done.endedAt, now)}</span>}
          </p>
          {done.summary !== undefined && done.summary !== '' && <p className="review__summary">{done.summary}</p>}
          {outdated && <p className="review__outdated" data-review-outdated="">The code changed after this review.</p>}
          <Findings key={done.id} build={build} review={done} primary={!outdated} />
        </div>
      )}
      {running === null && <ReviewStart build={build} again={done !== null || stopped !== null} primary={done === null || outdated} />}
      {earlier.length > 0 && (
        <ul className="review__rounds" aria-label="Earlier rounds">
          {earlier.map((r) => <li key={r.id}>{roundLine(r)}</li>)}
        </ul>
      )}
    </section>
  );
}

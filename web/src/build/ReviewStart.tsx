import type { BuildView, ReviewPreview, ReviewerId, ReviewerStatus } from '@shared/schema';
import { useEffect, useId, useState } from 'react';
import { ApiError, errorMessage } from '../api/client';
import { loadReviewers, previewReview, startReview, useBuilds } from '../state/builds';
import { Button } from '../ui/Button';
import { withCode } from '../ui/with-code';

export const REVIEWER_NAMES: Record<ReviewerId, string> = { codex: 'Codex', claude: 'Claude' };
const VENDORS: Record<ReviewerId, string> = { codex: 'OpenAI', claude: 'Anthropic' };

/** The reviewer from the vendor that did not write the code. */
export function defaultReviewer(build: Pick<BuildView, 'implementer'>): ReviewerId {
  return build.implementer === 'codex' ? 'claude' : 'codex';
}

export function disclosure(preview: ReviewPreview, reviewer: ReviewerId): string {
  const files = `${preview.files} ${preview.files === 1 ? 'file' : 'files'}`;
  return `Sends ${files} (+${preview.insertions} −${preview.deletions}), the spec and the plan to ${VENDORS[reviewer]} on your account.`;
}

type Change = { preview: ReviewPreview | null; reason: string | null };

/** What a review would cover, or why there is nothing to review. Asked again whenever `stamp` changes. */
function useChange(buildId: string, stamp: string): Change {
  const [change, setChange] = useState<Change>({ preview: null, reason: null });
  useEffect(() => {
    let current = true;
    previewReview(buildId).then(
      (preview) => current && setChange({ preview, reason: null }),
      (cause: unknown) => current && setChange({ preview: null, reason: cause instanceof ApiError ? cause.message : errorMessage(cause) }),
    );
    return () => {
      current = false;
    };
  }, [buildId, stamp]);
  return change;
}

export type ReviewStartProps = {
  build: BuildView;
  /** "Review with …" the first time, "Review again with …" afterwards. */
  again: boolean;
  /** The one primary action of the section, when nothing else is. */
  primary: boolean;
};

/**
 * The way a review is asked for: one button, one line saying what leaves the machine and to whom,
 * an optional focus, and a disclosure for the rarely changed choices. No dialog.
 */
export function ReviewStart({ build, again, primary }: ReviewStartProps) {
  const reviewers = useBuilds((state) => state.reviewers);
  const [choice, setChoice] = useState<ReviewerId | null>(null);
  const [focus, setFocus] = useState('');
  const [baseRef, setBaseRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const reviewer = choice ?? defaultReviewer(build);
  const lastReview = build.reviews.at(-1);
  const { preview, reason } = useChange(build.id, `${build.baseRef}|${lastReview?.id}|${lastReview?.status}|${lastReview?.outdated}`);
  useEffect(() => {
    void loadReviewers().catch(() => undefined);
  }, []);

  const status: ReviewerStatus | undefined = reviewers?.find((r) => r.id === reviewer);
  const blocked = status?.ok === false ? (status.reason ?? `${REVIEWER_NAMES[reviewer]} is not available.`) : reason;
  const start = () => {
    if (blocked !== null || busy) return;
    setBusy(true);
    setError(null);
    startReview(build.id, {
      reviewer,
      ...(focus.trim() !== '' && { focus: focus.trim() }),
      ...(baseRef.trim() !== '' && { baseRef: baseRef.trim() }),
    })
      .then(() => setFocus(''), (cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="review-start" data-review-start="">
      <div className="review-start__row">
        <Button
          variant={primary && blocked === null ? 'primary' : 'outline'}
          loading={busy}
          aria-disabled={blocked !== null || undefined}
          aria-describedby={`${ids}-note`}
          onClick={start}
        >
          {`${again ? 'Review again' : 'Review'} with ${REVIEWER_NAMES[reviewer]}`}
        </Button>
        <input
          className="ses-field review-start__focus"
          type="text"
          aria-label="What the reviewer should look at in particular (optional)"
          placeholder="Anything to look at in particular? (optional)"
          maxLength={500}
          value={focus}
          onChange={(event) => setFocus(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') start();
          }}
        />
      </div>
      <p id={`${ids}-note`} className="review-start__note" data-blocked={blocked !== null || undefined}>
        {blocked !== null ? withCode(blocked) : preview === null ? 'Looking at what has changed…' : disclosure(preview, reviewer)}
      </p>
      <details className="review-start__more">
        <summary>Change reviewer or base</summary>
        <div className="review-start__choices">
          <label htmlFor={`${ids}-reviewer`}>Reviewer</label>
          <select id={`${ids}-reviewer`} className="ses-field" value={reviewer} onChange={(event) => setChoice(event.target.value as ReviewerId)}>
            {(Object.keys(REVIEWER_NAMES) as ReviewerId[]).map((id) => <option key={id} value={id}>{REVIEWER_NAMES[id]}</option>)}
          </select>
          <label htmlFor={`${ids}-base`}>Compare against</label>
          <input
            id={`${ids}-base`} className="ses-field" type="text" maxLength={200}
            placeholder={build.baseRef?.slice(0, 7) ?? 'a commit'} value={baseRef} onChange={(event) => setBaseRef(event.target.value)}
          />
        </div>
      </details>
      {error && <p className="build__error" role="alert">{error}</p>}
    </div>
  );
}

import type { Brief, SessionEntry } from '@shared/schema';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { Button } from '../ui/Button';
import { dismissOffer, looksLikeBuild, offerDismissed, trackAsBuild } from './build-actions';

export type TrackOfferProps = { entry: SessionEntry; brief: Brief; onTracked: () => void };

/** One line in the Brief of a session that wrote a spec or plan and is in no build. */
export function TrackOffer({ entry, brief, onTracked }: TrackOfferProps) {
  const [hidden, setHidden] = useState(() => offerDismissed(entry.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (entry.build !== undefined || hidden || !looksLikeBuild(brief)) return null;
  const track = () => {
    setBusy(true);
    setError(null);
    trackAsBuild(entry.id).then(onTracked, (cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
  };
  const dismiss = () => {
    dismissOffer(entry.id);
    setHidden(true);
  };
  return (
    <div className="build-offer" data-build-offer="">
      <p className="build-offer__text">This session wrote a spec or a plan. Track it as a build to see its phases and have it reviewed.</p>
      <div className="build-offer__actions">
        <Button size="sm" loading={busy} onClick={track}>Track as a build</Button>
        <Button size="sm" variant="quiet" onClick={dismiss}>Not now</Button>
      </div>
      {error && <p className="build__error" role="alert">{error}</p>}
    </div>
  );
}

import { SEVERITIES, type BuildView, type Finding, type Review, type Severity } from '@shared/schema';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { clock, useNow } from '../session/format';
import { sendFindings, setFinding } from '../state/builds';
import { useSessions } from '../state/sessions';
import { Button } from '../ui/Button';

const GROUP_NAMES: Record<Severity, string> = { blocker: 'Blockers', major: 'Major', minor: 'Minor', note: 'Notes' };
const HEAVY: readonly Severity[] = ['blocker', 'major'];

const where = (f: Finding): string | null => (f.file === undefined ? null : `${f.file}${f.line === undefined ? '' : `:${f.line}`}`);

type RowProps = { finding: Finding; checked: boolean; onCheck: (checked: boolean) => void; startsOpen: boolean };

/** One finding: a ruled row, its detail behind its title. Everything a reviewer wrote is plain text. */
function FindingRow({ finding, checked, onCheck, startsOpen }: RowProps) {
  const [open, setOpen] = useState(startsOpen);
  const id = useId();
  const place = where(finding);
  return (
    <li className="finding" data-finding={finding.id}>
      <input type="checkbox" className="finding__check" aria-label={`Send “${finding.title}”`} checked={checked} onChange={(e) => onCheck(e.target.checked)} />
      <div className="finding__body">
        <button type="button" className="finding__title" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {finding.title}
        </button>
        {place !== null && <code className="finding__where">{place}</code>}
        <div id={id} className="finding__detail" hidden={!open}>
          {finding.detail !== '' && <p>{finding.detail}</p>}
          {finding.suggestion !== undefined && <p><span className="finding__lead">Suggested: </span>{finding.suggestion}</p>}
        </div>
      </div>
    </li>
  );
}

/** Findings that left the list, as one line each kind: sent (with where), fixed, dismissed (restorable). */
function Records({ build, review, onError }: { build: BuildView; review: Review; onError: (m: string | null) => void }) {
  const entries = useSessions((state) => state.entries);
  const now = useNow();
  const [shown, setShown] = useState(false);
  const of = (state: Finding['state']) => review.findings.filter((f) => f.state === state);
  const sent = of('sent');
  const dismissed = of('dismissed');
  const fixed = of('fixed');
  const targets = [...new Set(sent.map((f) => f.sentTo).filter((s): s is string => s !== undefined))];
  const restore = (id: string) => {
    onError(null);
    setFinding(build.id, review.id, id, 'open').catch((cause: unknown) => onError(errorMessage(cause)));
  };
  if (sent.length + dismissed.length + fixed.length === 0) return null;
  return (
    <ul className="finding-records">
      {fixed.length > 0 && <li className="finding-records__line">{`${fixed.length} from the last round fixed`}</li>}
      {targets.map((target) => {
        const mine = sent.filter((f) => f.sentTo === target);
        const at = Math.max(...mine.map((f) => f.sentAt ?? 0));
        return (
          <li key={target} className="finding-records__line" data-record="sent">
            {`${mine.length} sent to `}
            <Link to={`/s/${target}`}>{entries[target]?.title ?? 'a session'}</Link>
            {at > 0 && <span className="num">{` · ${clock(at, now)}`}</span>}
          </li>
        );
      })}
      {dismissed.length > 0 && (
        <li className="finding-records__line" data-record="dismissed">
          {`${dismissed.length} dismissed · `}
          <button type="button" className="finding-records__show" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
          {shown && (
            <ul className="finding-records__list">
              {dismissed.map((f) => (
                <li key={f.id}>
                  <span className="truncate">{f.title}</span>
                  <Button size="sm" variant="quiet" onClick={() => restore(f.id)}>Restore</Button>
                </li>
              ))}
            </ul>
          )}
        </li>
      )}
    </ul>
  );
}

export type FindingsProps = {
  build: BuildView;
  review: Review;
  /** Sending is the section's primary action (it is not when the review is outdated). */
  primary: boolean;
};

/** The open findings of a review, grouped by weight, with the two things to do with them: send or dismiss. */
export function Findings({ build, review, primary }: FindingsProps) {
  const entries = useSessions((state) => state.entries);
  const open = review.findings.filter((f) => f.state === 'open');
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set(open.filter((f) => HEAVY.includes(f.severity)).map((f) => f.id)));
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'dismiss' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const targetId = useId();
  const chosen = open.filter((f) => checked.has(f.id)).map((f) => f.id);
  const to = target !== null && build.sessionIds.includes(target) ? target : (build.implementingSessionId ?? build.sessionIds.at(-1) ?? null);

  const act = (kind: 'send' | 'dismiss', work: () => Promise<unknown>) => {
    if (busy !== null || chosen.length === 0) return;
    setBusy(kind);
    setError(null);
    work().catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(null));
  };
  const send = () => act('send', () => (to === null ? Promise.reject(new Error('This build has no session to send to.')) : sendFindings(build.id, review.id, chosen, to)));
  const dismiss = () => act('dismiss', () => Promise.all(chosen.map((id) => setFinding(build.id, review.id, id, 'dismissed'))));
  const toggle = (id: string, on: boolean) => setChecked((current) => new Set(on ? [...current, id] : [...current].filter((x) => x !== id)));

  return (
    <div className="findings">
      {SEVERITIES.map((severity) => {
        const group = open.filter((f) => f.severity === severity);
        if (group.length === 0) return null;
        return (
          <section key={severity} className="findings__group" aria-label={`${GROUP_NAMES[severity]}, ${group.length}`}>
            <h4 className="findings__heading">{GROUP_NAMES[severity]} <span className="num">{group.length}</span></h4>
            <ul className="findings__list">
              {group.map((f) => (
                <FindingRow key={f.id} finding={f} checked={checked.has(f.id)} onCheck={(on) => toggle(f.id, on)} startsOpen={severity === 'blocker'} />
              ))}
            </ul>
          </section>
        );
      })}
      {open.length > 0 && (
        <div className="findings__actions">
          <Button variant={primary && chosen.length > 0 ? 'primary' : 'outline'} loading={busy === 'send'} disabled={chosen.length === 0} onClick={send}>
            {`Send ${chosen.length} to session`}
          </Button>
          {build.sessionIds.length > 1 && (
            <>
              <label className="visually-hidden" htmlFor={targetId}>Session the findings go to</label>
              <select id={targetId} className="ses-field findings__target" value={to ?? ''} onChange={(event) => setTarget(event.target.value)}>
                {build.sessionIds.map((id) => <option key={id} value={id}>{entries[id]?.title ?? 'A session that is no longer here'}</option>)}
              </select>
            </>
          )}
          <Button variant="quiet" loading={busy === 'dismiss'} disabled={chosen.length === 0} onClick={dismiss}>Dismiss</Button>
        </div>
      )}
      {error && <p className="build__error" role="alert">{error}</p>}
      <Records build={build} review={review} onError={setError} />
    </div>
  );
}

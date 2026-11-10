/* Placeholder for Task W2, which replaces this file with the Network view. */
import { Link } from 'react-router-dom';
import { useGroupedSessions, useSessions } from '../state/sessions';
import { Skeleton } from '../ui/Skeleton';
import { StateMark, attentionLabel } from '../ui/StateMark';

export function Network() {
  const loaded = useSessions((state) => state.loaded);
  const groups = useGroupedSessions();

  if (!loaded) {
    return (
      <div className="placeholder placeholder__skeleton" aria-busy="true" aria-label="Loading sessions">
        <Skeleton width="30%" />
        <Skeleton />
        <Skeleton />
      </div>
    );
  }
  return (
    <div className="placeholder">
      <h1>Network</h1>
      {groups.length === 0 && <p>No sessions yet. Sessions you start in a terminal or here will appear as lines.</p>}
      {groups.map((group) => (
        <section key={group.attention} className="placeholder__group">
          <h2>
            <StateMark attention={group.attention} size="sm" decorative />
            {attentionLabel(group.attention)}
          </h2>
          {group.entries.map((entry) => (
            <Link key={entry.id} to={`/s/${entry.id}`} className="placeholder__row">
              <span className="truncate">{entry.title}</span>
              <span className="truncate">{entry.standing}</span>
            </Link>
          ))}
        </section>
      ))}
    </div>
  );
}

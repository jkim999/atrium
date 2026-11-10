/* Placeholder for Task W3, which replaces this file with the Session view. */
import { Link, useParams } from 'react-router-dom';
import { useSessions } from '../state/sessions';

export function SessionView() {
  const { id = '' } = useParams();
  const entry = useSessions((state) => state.entries[id]);
  return (
    <div className="placeholder">
      <h1>{entry?.title ?? 'Session'}</h1>
      <p className="mono">{id}</p>
      <Link to="/">Back to the Network</Link>
    </div>
  );
}

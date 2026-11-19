import type { BuildView, SessionEntry } from '@shared/schema';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { setMember } from '../state/builds';
import { useSessions } from '../state/sessions';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Popover } from '../ui/Popover';
import { StateMark, attentionLabel } from '../ui/StateMark';

/** Sessions that could join: in the same directory and in no build. */
export function candidates(build: BuildView, entries: Record<string, SessionEntry>): SessionEntry[] {
  return Object.values(entries)
    .filter((e) => e.cwd === build.cwd && e.build === undefined && !build.sessionIds.includes(e.id) && !e.archived)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 12);
}

/** The build's sessions as state marks that navigate, and the way to add or remove one. */
export function Members({ build, currentId }: { build: BuildView; currentId: string }) {
  const entries = useSessions((state) => state.entries);
  const [error, setError] = useState<string | null>(null);
  const change = (sessionId: string, member: boolean) => {
    setError(null);
    setMember(build.id, sessionId, member).catch((cause: unknown) => setError(errorMessage(cause)));
  };
  const open = candidates(build, entries);
  return (
    <div className="build-members">
      <ul className="build-members__list">
        {build.sessionIds.map((id) => {
          const entry = entries[id];
          const title = entry?.title ?? 'A session that is no longer here';
          return (
            <li key={id} className="build-members__item" data-current={id === currentId || undefined}>
              {entry ? <StateMark attention={entry.attention} size="sm" decorative /> : <span className="build-members__gone" aria-hidden="true" />}
              {entry && id !== currentId ? (
                <Link className="build-members__title truncate" to={`/s/${id}`} title={title}>{title}</Link>
              ) : (
                <span className="build-members__title truncate" title={title}>{title}</span>
              )}
              {entry && <span className="visually-hidden">{`, ${attentionLabel(entry.attention)}`}</span>}
              {id === currentId && <span className="build-members__here">this session</span>}
              {id === build.implementingSessionId && build.sessionIds.length > 1 && <span className="build-members__here">gets findings</span>}
              <IconButton label={`Remove “${title}” from the build`} size="sm" onClick={() => change(id, false)}>
                <X size={12} aria-hidden="true" />
              </IconButton>
            </li>
          );
        })}
      </ul>
      {open.length > 0 && (
        <Popover
          label="Add a session to the build"
          placement="bottom-start"
          className="ses-menu"
          trigger={(trigger) => <Button size="sm" variant="quiet" icon={<Plus size={14} aria-hidden="true" />} {...trigger}>Add a session</Button>}
        >
          {(close) => (
            <ul className="ses-menu__list">
              {open.map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="ses-menu__item" onClick={() => { close(); change(entry.id, true); }}>
                    <StateMark attention={entry.attention} size="sm" decorative />
                    <span className="truncate">{entry.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Popover>
      )}
      {error && <p className="build__error" role="alert">{error}</p>}
    </div>
  );
}

import type { SessionEntry, StandingSource } from '@shared/schema';
import { Ellipsis, Moon, Pin, SquareTerminal } from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PhaseMark } from '../build/PhaseTrack';
import { IconButton } from '../ui/IconButton';
import { openSessionMenu, sessionMenuHandler } from '../ui/session-menu-store';
import { withCode } from '../ui/with-code';
import { useSessions } from '../state/sessions';
import { Line } from './Line';
import { Age } from './age';
import { useStationDetails } from './station-details';

/* A standing sentence is tagged when a model wrote it or Atrium inferred it (spec §6.2). */
const TAGGED: Partial<Record<StandingSource, string>> = { recap: 'recap', summary: 'summary', inferred: 'inferred' };
const TAG_TITLES: Record<string, string> = {
  recap: "From Claude Code's own recap of the session",
  summary: 'From a model-written summary',
  inferred: 'Inferred from the last reply; the session did not ask through a prompt',
};

export type SessionRowProps = {
  entry: SessionEntry;
  /** True for the one row that is the list's tab stop. */
  active: boolean;
  onActive: (id: string) => void;
};

function Standing({ entry }: { entry: SessionEntry }) {
  const tag = TAGGED[entry.standingSource];
  return (
    <div className="session-row__standing">
      <p className="session-row__sentence" title={entry.standing}>
        {tag && (
          <span className="session-row__tag" title={TAG_TITLES[tag]}>
            <span data-standing-tag="">{tag}</span>
            {entry.standingAt !== undefined && <Age at={entry.standingAt} className="num" />}
          </span>
        )}
        <span>{withCode(entry.standing)}</span>
      </p>
      <div className="session-row__chips">
        {entry.live === 'external' && (
          <span
            className="session-row__live"
            data-live-tag=""
            title={entry.externalPid === undefined ? 'Running in a terminal' : `Running in a terminal (pid ${entry.externalPid})`}
          >
            <SquareTerminal size={12} aria-hidden="true" />
            in terminal
          </span>
        )}
        {entry.unseenStations > 0 && (
          <span className="session-row__unseen num" data-unseen-chip="">
            +{entry.unseenStations}
            <span className="visually-hidden">{entry.unseenStations === 1 ? ' unseen turn' : ' unseen turns'}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/** Put it away, or open its menu. Shown on hover and focus; always there where nothing hovers. */
function RowTools({ entry, active }: { entry: SessionEntry; active: boolean }) {
  const canQuiet = entry.attention !== 'quiet' && entry.attention !== 'working';
  return (
    <div className="session-row__tools">
      {canQuiet && (
        <IconButton label="Move to Quiet" size="sm" tabIndex={active ? 0 : -1} onClick={() => void useSessions.getState().moveToQuiet([entry.id])}>
          <Moon size={14} aria-hidden="true" />
        </IconButton>
      )}
      <IconButton
        label="Session menu"
        size="sm"
        tabIndex={active ? 0 : -1}
        aria-haspopup="dialog"
        onClick={(event) => openSessionMenu(entry.id, event.currentTarget)}
      >
        <Ellipsis size={14} aria-hidden="true" />
      </IconButton>
    </div>
  );
}

function TitleBlock({ entry, active, onActive }: SessionRowProps) {
  return (
    <div className="session-row__block">
      <Link
        to={`/s/${entry.id}`}
        className="session-row__title"
        data-row-link=""
        title={entry.title}
        tabIndex={active ? 0 : -1}
        onFocus={() => onActive(entry.id)}
      >
        {entry.title}
      </Link>
      <div className="session-row__meta">
        {entry.pinned && (
          <span className="session-row__pin" title="Pinned">
            <Pin size={12} aria-hidden="true" />
            <span className="visually-hidden">Pinned</span>
          </span>
        )}
        <span className="session-row__place" title={entry.cwd} data-branch={entry.branch ? '' : undefined}>
          <span className="session-row__project">{entry.project}</span>
          {entry.branch && (
            <>
              {/* Drawn, with the character kept for readers: the face's own middle dot sits off-centre. */}
              <span className="session-row__sep"><span className="visually-hidden"> · </span></span>
              <span className="session-row__branch">{entry.branch}</span>
            </>
          )}
        </span>
        {entry.origin === 'programmatic' && <span className="session-row__kind">batch</span>}
        {entry.archived && <span className="session-row__kind">archived</span>}
        {entry.build && <PhaseMark build={entry.build} compact />}
        <Age at={entry.updatedAt} className="session-row__age num" />
      </div>
    </div>
  );
}

/**
 * One session: title block, line, standing sentence. Not a card — a ruled row.
 * The title is the link; it is stretched over the whole row, and the station
 * buttons sit above it, so the row opens the session and a station opens it at
 * that turn.
 */
export const SessionRow = memo(function SessionRow({ entry, active, onActive }: SessionRowProps) {
  const navigate = useNavigate();
  const [wanted, setWanted] = useState(false);
  const stations = useStationDetails(entry, wanted);
  const want = useCallback(() => setWanted(true), []);
  const openAt = useCallback(
    (uuid: string) => navigate(`/s/${entry.id}?station=${encodeURIComponent(uuid)}`),
    [navigate, entry.id],
  );

  return (
    <li className="session-row" data-session={entry.id} data-attention={entry.attention} onContextMenu={sessionMenuHandler(entry.id)}>
      <TitleBlock entry={entry} active={active} onActive={onActive} />
      <div className="session-row__line" onPointerEnter={want} onFocus={want}>
        <Line
          marks={entry.tail}
          total={entry.stationCount}
          attention={entry.attention}
          running={entry.running}
          size="row"
          stations={stations}
          onStation={openAt}
          memory={`row:${entry.id}`}
        />
      </div>
      <Standing entry={entry} />
      <RowTools entry={entry} active={active} />
      {/* Drawn once by RowFlow when this session comes to need the owner; otherwise invisible. */}
      <span className="session-row__flag" data-row-flag="" aria-hidden="true" />
    </li>
  );
});

import type { Brief, SessionEntry } from '@shared/schema';
import { ArrowLeft, PanelRightOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { Line } from '../network/Line';
import { IconButton } from '../ui/IconButton';
import { HeaderMenu } from './HeaderMenu';
import { NewBadge } from './SidePanel';
import { TitleBlock } from './TitleBlock';
import { useNow } from './format';
import { lineStations } from './model';

export type HeaderProps = {
  entry: SessionEntry;
  brief: Brief;
  activeStation: string | null;
  onStation: (uuid: string) => void;
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
  onRename: (title: string) => Promise<void>;
  onFlags: (flags: { pinned?: boolean; archived?: boolean }) => Promise<void>;
  onMarkUnseen: () => Promise<void>;
  panelCollapsed: boolean;
  /** Unviewed visuals; shown on the show-panel control while the panel is hidden. */
  unviewed: number;
  onShowPanel: () => void;
};

/** Title block, then this session's whole line (the Line scrolls itself and keeps its newest end in view). */
export function Header(props: HeaderProps) {
  const { entry, brief, renaming, onRenaming } = props;
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const stations = useMemo(() => lineStations(brief, entry), [brief, entry]);

  const rename = (title: string) => {
    setError(null);
    props.onRename(title).catch((cause: unknown) => setError(errorMessage(cause)));
  };
  const startRenaming = (next: boolean) => {
    if (next) setError(null);
    onRenaming(next);
  };

  return (
    <header className="ses-head">
      <Link className="ses-head__home" to="/" aria-label="Back to the Network" title="Back to the Network (g h)">
        <ArrowLeft size={16} aria-hidden="true" />
      </Link>
      <TitleBlock entry={entry} renaming={renaming} onRenaming={startRenaming} onRename={rename} error={error} now={now} />
      <div className="ses-head__line">
        {stations.length === 0 ? (
          <p className="ses-head__empty">No turns yet.</p>
        ) : (
          <Line
            marks={stations}
            stations={stations}
            total={stations.length}
            attention={entry.attention}
            running={entry.running}
            size="full"
            onStation={props.onStation}
            activeUuid={props.activeStation ?? undefined}
          />
        )}
      </div>
      <div className="ses-head__tools">
        <HeaderMenu
          entry={entry}
          onRename={() => startRenaming(true)}
          onFlags={props.onFlags}
          onMarkUnseen={props.onMarkUnseen}
          onError={setError}
        />
        {props.panelCollapsed && (
          <IconButton
            className="ses-head__show"
            label={props.unviewed > 0 ? `Show the side panel (${props.unviewed} new on the canvas)` : 'Show the side panel'}
            onClick={props.onShowPanel}
          >
            <PanelRightOpen size={16} aria-hidden="true" />
            <NewBadge count={props.unviewed} />
          </IconButton>
        )}
      </div>
    </header>
  );
}

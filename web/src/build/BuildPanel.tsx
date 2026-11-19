import type { Phase, SessionEntry } from '@shared/schema';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { loadBuild, patchBuild, useBuild } from '../state/builds';
import { onLiveReconnect } from '../state/live';
import { Skeleton } from '../ui/Skeleton';
import { Artifacts } from './Artifacts';
import { BuildMenu } from './BuildMenu';
import { Members } from './Members';
import { PhaseTrack } from './PhaseTrack';
import { ReviewSection } from './ReviewSection';

function TitleField({ title, onCommit, onCancel }: { title: string; onCommit: (title: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const next = event.currentTarget.value.trim();
      if (next === '' || next === title) onCancel();
      else onCommit(next);
    }
  };
  return <input ref={ref} className="ses-field build__title-field" type="text" aria-label="Build title" defaultValue={title} maxLength={200} onKeyDown={onKeyDown} onBlur={onCancel} />;
}

/** The Build tab: the phase track, what the build is made of, its sessions and its reviews. Ruled sections, no cards. */
export function BuildPanel({ entry }: { entry: SessionEntry }) {
  const buildId = entry.build?.id;
  const build = useBuild(buildId);
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);

  useEffect(() => {
    if (buildId === undefined) return;
    const load = () => void loadBuild(buildId).then(() => setError(null), (cause: unknown) => setError(errorMessage(cause)));
    load();
    return onLiveReconnect(load);
  }, [buildId]);

  const reachable = useMemo(
    () => new Set((Object.keys(build?.evidence ?? {}) as Phase[])),
    [build?.evidence],
  );
  if (entry.build === undefined) return null;
  if (build === null) {
    return (
      <div className="build">
        {error === null ? <><Skeleton width="60%" height={20} /><Skeleton height={32} /><Skeleton height={72} /></> : <p className="build__error" role="alert">{error}</p>}
      </div>
    );
  }
  const goTo = (phase: Phase) => {
    const at = build.evidence[phase];
    if (at !== undefined) navigate(`/s/${at.sessionId}?station=${encodeURIComponent(at.stationUuid)}`);
  };
  const rename = (title: string) => {
    setRenaming(false);
    patchBuild(build.id, { title }).catch((cause: unknown) => setError(errorMessage(cause)));
  };

  return (
    <div className="build" data-build={build.id}>
      <header className="build__head">
        {renaming
          ? <TitleField title={build.title} onCommit={rename} onCancel={() => setRenaming(false)} />
          : <h2 className="build__title truncate" title={build.title}>{build.title}</h2>}
        <BuildMenu build={build} onRename={() => void setTimeout(() => setRenaming(true))} onError={setError} />
      </header>
      {error && <p className="build__error" role="alert">{error}</p>}
      <PhaseTrack phases={build.phases} needsOwner={build.openFindings > 0} size="full" reachable={reachable} onPhase={goTo} />
      <section className="build__section" aria-label="Artifacts">
        <Artifacts build={build} />
      </section>
      <section className="build__section" aria-label="Sessions">
        <h3 className="build__heading">Sessions</h3>
        <Members build={build} currentId={entry.id} />
      </section>
      <ReviewSection build={build} />
    </div>
  );
}

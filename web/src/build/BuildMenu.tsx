import { PHASES, type BuildView, type PatchBuildBody, type Phase } from '@shared/schema';
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import { patchBuild, removeBuild } from '../state/builds';
import { IconButton } from '../ui/IconButton';
import { Popover } from '../ui/Popover';
import { PHASE_LABELS } from './PhaseTrack';

export type BuildMenuProps = { build: BuildView; onRename: () => void; onError: (message: string | null) => void };

type Item = { label: string; run: () => Promise<unknown> | void; keepOpen?: boolean };

/** What the menu offers for a build in this state. Overrides are rare, so they live here and not on the track. */
export function menuItems(build: BuildView, o: { onRename: () => void; confirming: boolean; confirm: () => void }): Item[] {
  const patch = (body: PatchBuildBody) => () => patchBuild(build.id, body);
  const override = (phase: Phase, to: 'done' | 'skipped') => patch({ phaseOverrides: { ...build.phaseOverrides, [phase]: to } });
  const ahead = PHASES.find((phase) => build.phases[phase] === 'ahead');
  const closed = build.closedAt !== null;
  return [
    ...(build.active !== null ? [{ label: `Mark ${PHASE_LABELS[build.active]} done`, run: override(build.active, 'done') }] : []),
    ...(ahead !== undefined && !closed ? [{ label: `Skip ${PHASE_LABELS[ahead]}`, run: override(ahead, 'skipped') }] : []),
    ...(Object.keys(build.phaseOverrides).length > 0 ? [{ label: 'Clear overrides', run: patch({ phaseOverrides: {} }) }] : []),
    { label: 'Rename', run: o.onRename },
    { label: closed ? 'Reopen build' : 'Close build', run: patch({ closed: !closed }) },
    o.confirming
      ? { label: 'Stop tracking and delete its reviews', run: () => removeBuild(build.id) }
      : { label: 'Stop tracking…', run: o.confirm, keepOpen: true },
  ];
}

export function BuildMenu({ build, onRename, onError }: BuildMenuProps) {
  const [confirming, setConfirming] = useState(false);
  const choose = (item: Item, close: () => void) => {
    if (item.keepOpen !== true) close();
    onError(null);
    Promise.resolve()
      .then(item.run)
      .catch((cause: unknown) => onError(`${item.label} failed: ${cause instanceof Error ? cause.message : 'unknown error'}`));
  };
  return (
    <Popover
      label="Build menu"
      placement="bottom-end"
      className="ses-menu"
      trigger={(trigger) => (
        <IconButton label="Build menu" size="sm" {...trigger} onClick={() => { setConfirming(false); trigger.onClick(); }}>
          <Ellipsis size={14} aria-hidden="true" />
        </IconButton>
      )}
    >
      {(close) => (
        <ul className="ses-menu__list">
          {menuItems(build, { onRename, confirming, confirm: () => setConfirming(true) }).map((item) => (
            <li key={item.label}>
              <button type="button" className="ses-menu__item" onClick={() => choose(item, close)}>{item.label}</button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}

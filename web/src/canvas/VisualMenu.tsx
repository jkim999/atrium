import { Ellipsis, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Popover } from '../ui/Popover';
import './visual-menu.css';

export type VisualMenuProps = {
  title: string;
  /** Resolves true when the visual was deleted. */
  onDelete: () => Promise<boolean>;
};

/**
 * Actions on the visual whose tab is selected. Delete asks for confirmation inside the menu
 * itself (no browser dialog): the first press arms it, the second deletes.
 */
export function VisualMenu({ title, onDelete }: VisualMenuProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const remove = async (close: () => void) => {
    setDeleting(true);
    const done = await onDelete();
    setDeleting(false);
    if (done) close();
  };
  return (
    <Popover
      label="Visual actions"
      placement="bottom-end"
      className="visual-menu"
      onOpenChange={(open) => {
        if (!open) setConfirming(false);
      }}
      trigger={(trigger) => (
        <IconButton label="Visual actions" size="sm" {...trigger}>
          <Ellipsis size={14} aria-hidden="true" />
        </IconButton>
      )}
    >
      {(close) =>
        confirming ? (
          <div className="visual-menu__confirm" role="group" aria-label="Confirm delete">
            <p className="visual-menu__question">{`Delete “${title}”? This can't be undone.`}</p>
            <div className="visual-menu__actions">
              <Button size="sm" variant="primary" loading={deleting} onClick={() => void remove(close)}>
                Delete visual
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <ul className="visual-menu__list">
            <li>
              <button type="button" className="visual-menu__item" onClick={() => setConfirming(true)}>
                <Trash2 size={14} aria-hidden="true" />
                Delete…
              </button>
            </li>
          </ul>
        )
      }
    </Popover>
  );
}

import { Search } from 'lucide-react';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { Kbd } from './Kbd';
import { paletteShortcut, usePalette } from './palette-store';

const KEY_SHORTCUTS = 'Meta+K Control+K';

/** The quiet "Search" control that opens the command palette. `compact` is the icon-only form for narrow chrome. */
export function PaletteTrigger({ compact = false }: { compact?: boolean }) {
  const show = usePalette((state) => state.show);
  if (compact) {
    return (
      <IconButton label={`Search sessions (${paletteShortcut()})`} aria-keyshortcuts={KEY_SHORTCUTS} onClick={show}>
        <Search size={16} aria-hidden="true" />
      </IconButton>
    );
  }
  return (
    <Button
      variant="quiet"
      size="sm"
      icon={<Search size={14} aria-hidden="true" />}
      aria-keyshortcuts={KEY_SHORTCUTS}
      onClick={show}
    >
      Search
      <Kbd>{paletteShortcut()}</Kbd>
    </Button>
  );
}

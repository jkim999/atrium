/** Whether the command palette is open. Any surface may open it; `Palette` (mounted once in the shell) renders it. */
import { create } from 'zustand';

type PaletteState = {
  open: boolean;
  /** What had focus when the palette opened; focus returns there when it closes. */
  opener: Element | null;
  show(): void;
  hide(): void;
  toggle(): void;
};

export const usePalette = create<PaletteState>()((set, get) => ({
  open: false,
  opener: null,
  show: () => {
    if (!get().open) set({ open: true, opener: document.activeElement });
  },
  hide: () => set({ open: false }),
  toggle: () => (get().open ? get().hide() : get().show()),
}));

/** `⌘K` on Apple platforms, `Ctrl K` elsewhere: the label shown beside controls that open the palette. */
export function paletteShortcut(): string {
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform;
  return /Mac|iPhone|iPad/.test(platform) ? '⌘K' : 'Ctrl K';
}

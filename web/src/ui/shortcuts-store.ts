/** Whether the keyboard-shortcut sheet is open. `Shortcuts` (mounted once in the shell) renders it. */
import { create } from 'zustand';

type ShortcutsState = {
  open: boolean;
  /** What had focus when the sheet opened; focus returns there when it closes. */
  opener: Element | null;
  show(): void;
  hide(): void;
};

export const useShortcuts = create<ShortcutsState>()((set, get) => ({
  open: false,
  opener: null,
  show: () => {
    if (!get().open) set({ open: true, opener: document.activeElement });
  },
  hide: () => set({ open: false }),
}));

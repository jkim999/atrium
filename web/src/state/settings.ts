/**
 * Atrium's own settings, kept by the server in `ATRIUM_HOME/state.json`: whether
 * summaries are written without being asked for (each is a model call on the
 * owner's account), and whether builds and reviews are shown at all.
 */
import { SettingsSchema, type Settings } from '@shared/schema';
import { create } from 'zustand';
import { api } from '../api/client';

type SettingsState = {
  /** Null until the server has answered; a setting that is not known is not offered. */
  autoSummary: boolean | null;
  builds: boolean | null;
  load(): Promise<void>;
  setAutoSummary(on: boolean): Promise<void>;
  setBuilds(on: boolean): Promise<void>;
};

const known = (settings: Settings): Pick<SettingsState, 'autoSummary' | 'builds'> => ({
  autoSummary: settings.autoSummary,
  builds: settings.builds,
});

export const useSettings = create<SettingsState>()((set) => {
  const change = async (patch: Partial<Settings>): Promise<void> => {
    try {
      set(known(SettingsSchema.parse(await api.patch<unknown>('/settings', patch))));
    } catch (error) {
      console.error('[settings] could not be changed', error);
    }
  };
  return {
    autoSummary: null,
    builds: null,
    async load() {
      try {
        set(known(SettingsSchema.parse(await api.get<unknown>('/settings'))));
      } catch (error) {
        console.warn('[settings] could not be loaded', error);
      }
    },
    setAutoSummary: (on) => change({ autoSummary: on }),
    setBuilds: (on) => change({ builds: on }),
  };
});

export function resetSettingsForTests(): void {
  useSettings.setState({ autoSummary: null, builds: null });
}

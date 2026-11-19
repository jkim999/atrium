/**
 * Atrium's own settings, kept by the server in `ATRIUM_HOME/state.json`. Today
 * there is one: whether summaries are written without being asked for (each is
 * a model call on the owner's account).
 */
import { SettingsSchema } from '@shared/schema';
import { create } from 'zustand';
import { api } from '../api/client';

type SettingsState = {
  /** Null until the server has answered; a setting that is not known is not offered. */
  autoSummary: boolean | null;
  load(): Promise<void>;
  setAutoSummary(on: boolean): Promise<void>;
};

export const useSettings = create<SettingsState>()((set) => ({
  autoSummary: null,
  async load() {
    try {
      set({ autoSummary: SettingsSchema.parse(await api.get<unknown>('/settings')).autoSummary });
    } catch (error) {
      console.warn('[settings] could not be loaded', error);
    }
  },
  async setAutoSummary(on) {
    try {
      set({ autoSummary: SettingsSchema.parse(await api.patch<unknown>('/settings', { autoSummary: on })).autoSummary });
    } catch (error) {
      console.error('[settings] could not be changed', error);
    }
  },
}));

export function resetSettingsForTests(): void {
  useSettings.setState({ autoSummary: null });
}

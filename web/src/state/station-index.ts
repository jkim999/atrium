/**
 * Station labels the client already holds, for the command palette. Two sources:
 * the brief of whichever session is open (remembered for the rest of the page
 * load), and `GET /sessions/:id/stations`, the light peek the Network's row
 * tips also use, asked for by the palette a few sessions at a time. It never
 * fetches every session, and never the detail route (which starts a summary).
 */
import { StationSchema } from '@shared/schema';
import { create } from 'zustand';
import { api } from '../api/client';
import { useOpenSession } from './open-session';

export type StationLabel = { uuid: string; label: string };
export type KnownStations = { updatedAt: number; labels: readonly StationLabel[] };

type StationIndexState = {
  known: Record<string, KnownStations>;
  remember(id: string, updatedAt: number, labels: readonly StationLabel[]): void;
  /** Peek at sessions not yet held at this `updatedAt`. One request per session per change; failures are logged. */
  peek(sessions: ReadonlyArray<{ id: string; updatedAt: number }>): Promise<void>;
};

/* Requests in flight or settled, by `id@updatedAt`, so a query typed quickly asks once. */
let asked = new Set<string>();

const toLabels = (stations: ReadonlyArray<{ uuid: string; label: string }>): StationLabel[] =>
  stations.filter((station) => station.label.trim() !== '').map(({ uuid, label }) => ({ uuid, label }));

async function fetchLabels(id: string): Promise<StationLabel[]> {
  const parsed = StationSchema.array().safeParse(await api.get<unknown>(`/sessions/${encodeURIComponent(id)}/stations`));
  if (!parsed.success) throw new Error('The reply carried no readable stations.');
  return toLabels(parsed.data);
}

export const useStationIndex = create<StationIndexState>()((set, get) => ({
  known: {},

  remember(id, updatedAt, labels) {
    set({ known: { ...get().known, [id]: { updatedAt, labels } } });
  },

  async peek(sessions) {
    const wanted = sessions.filter(({ id, updatedAt }) => {
      const held = get().known[id];
      return !asked.has(`${id}@${updatedAt}`) && !(held && held.updatedAt >= updatedAt);
    });
    asked = new Set([...asked, ...wanted.map(({ id, updatedAt }) => `${id}@${updatedAt}`)]);
    await Promise.all(wanted.map(async ({ id, updatedAt }) => {
      try {
        get().remember(id, updatedAt, await fetchLabels(id));
      } catch (error) {
        // The palette still finds the session by title and project.
        console.warn(`[palette] turn labels for ${id} could not be loaded`, error);
      }
    }));
  },
}));

/* The open session's brief is already in memory; keep its labels after the owner moves on. */
let lastStations: unknown = null;
useOpenSession.subscribe((state) => {
  const detail = state.detail;
  if (!detail || detail.brief.stations === lastStations) return;
  lastStations = detail.brief.stations;
  useStationIndex.getState().remember(detail.entry.id, detail.entry.updatedAt, toLabels(detail.brief.stations));
});

export function resetStationIndexForTests(): void {
  asked = new Set();
  lastStations = null;
  useStationIndex.setState({ known: {} });
}

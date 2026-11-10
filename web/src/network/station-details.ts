/**
 * Station details for a row's hover tip. The index carries only marks, so the
 * label, prompt and activity come from the session's brief, fetched the first
 * time a row's line is pointed at and kept until the session changes.
 */
import { type SessionEntry, type Station, StationSchema } from '@shared/schema';
import { useEffect, useState } from 'react';
import { api } from '../api/client';

type Cached = { updatedAt: number; stations: Promise<Station[]> };

let cache = new Map<string, Cached>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function fetchStations(id: string): Promise<Station[]> {
  const detail = await api.get<unknown>(`/sessions/${id}`);
  const brief = isRecord(detail) ? detail.brief : undefined;
  const parsed = StationSchema.array().safeParse(isRecord(brief) ? brief.stations : undefined);
  if (!parsed.success) throw new Error('The session detail carried no readable stations.');
  return parsed.data;
}

function stationsFor(entry: SessionEntry): Promise<Station[]> {
  const hit = cache.get(entry.id);
  if (hit && hit.updatedAt === entry.updatedAt) return hit.stations;
  const stations = fetchStations(entry.id);
  cache = new Map(cache).set(entry.id, { updatedAt: entry.updatedAt, stations });
  return stations;
}

/** The session's stations once `wanted` is true and they have arrived; undefined until then. */
export function useStationDetails(entry: SessionEntry, wanted: boolean): Station[] | undefined {
  const [stations, setStations] = useState<Station[] | undefined>(undefined);
  const { id, updatedAt } = entry;

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    stationsFor(entry).then(
      (loaded) => {
        if (current) setStations(loaded);
      },
      (error: unknown) => {
        // The tip falls back to turn number and outcome; the row itself is unaffected.
        console.warn(`[network] station details for ${id} could not be loaded`, error);
      },
    );
    return () => {
      current = false;
    };
    // The entry object changes on every index update; only its identity and freshness matter here.
  }, [wanted, id, updatedAt]);

  return stations;
}

export function resetStationDetailsForTests(): void {
  cache = new Map();
}

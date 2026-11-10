/**
 * Shared clocks. Every relative age on the Network listens to one 30-second
 * interval, and every running readout to one 1-second interval, so time passing
 * re-renders only the small components that show it.
 */
import { useEffect, useState } from 'react';

type Listener = () => void;

export type Ticker = { subscribe(listener: Listener): () => void };

export function createTicker(intervalMs: number): Ticker {
  let listeners: readonly Listener[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    subscribe(listener) {
      listeners = [...listeners, listener];
      if (timer === null) {
        timer = setInterval(() => {
          for (const fn of listeners) fn();
        }, intervalMs);
      }
      return () => {
        listeners = listeners.filter((fn) => fn !== listener);
        if (listeners.length === 0 && timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
  };
}

/** Relative ages ("5m", "3h"). */
export const ageTicker = createTicker(30_000);
/** Elapsed time beside a running station. */
export const secondTicker = createTicker(1_000);

/** The current time, refreshed whenever `ticker` fires. */
export function useNow(ticker: Ticker): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    return ticker.subscribe(() => setNow(Date.now()));
  }, [ticker]);
  return now;
}

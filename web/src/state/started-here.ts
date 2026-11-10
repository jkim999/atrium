/** Sessions this page started itself, and when: the new-session flow brings a first drawing forward. */

let started: Record<string, number> = {};

export function noteStartedHere(sessionId: string, now = Date.now()): void {
  started = { ...started, [sessionId]: now };
}

/** True when this page started the session within the last `ms`. */
export function startedHereWithin(sessionId: string, ms: number, now = Date.now()): boolean {
  const at = started[sessionId];
  return at !== undefined && now - at <= ms;
}

export function resetStartedHereForTests(): void {
  started = {};
}

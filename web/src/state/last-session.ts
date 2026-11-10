/** The session the owner last had open in this page, so the Network can put focus back on its row. */

let last: string | null = null;

export function noteSessionOpened(sessionId: string): void {
  last = sessionId;
}

export function lastSessionOpened(): string | null {
  return last;
}

export function resetLastSessionForTests(): void {
  last = null;
}

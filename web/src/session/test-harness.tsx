/** Mounts the Session view on a scripted API, for tests. Never real transcript data. */
import type { ServerEvent, SessionDetail, TimelineItem } from '@shared/schema';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { setApiForTests } from '../api/client';
import { resetCanvasForTests } from '../state/canvas';
import { resetOpenSessionForTests, useOpenSession } from '../state/open-session';
import { resetSessionsForTests } from '../state/sessions';
import { SessionView } from './index';

export type Harness = {
  detail: SessionDetail;
  timeline: TimelineItem[];
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  scrollIntoView: ReturnType<typeof vi.fn>;
  /** Render `/s/:id` and wait for the conversation. */
  show(): Promise<ReturnType<typeof render>>;
  emit(event: ServerEvent): void;
  restore(): void;
};

/** Fresh stores, a scripted API serving `detail` and `timeline` (both may be reassigned), and a router. */
export function sessionHarness(detail: SessionDetail, timeline: TimelineItem[] = []): Harness {
  resetSessionsForTests();
  resetOpenSessionForTests();
  resetCanvasForTests();
  localStorage.clear();
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  const harness: Harness = {
    detail,
    timeline,
    get: vi.fn(async (path: string) => (path.includes('/timeline') ? harness.timeline : harness.detail)),
    post: vi.fn(async () => ({ uuid: 'sent-1' })),
    patch: vi.fn(async () => null),
    scrollIntoView,
    async show() {
      const view = render(
        <MemoryRouter initialEntries={[`/s/${harness.detail.entry.id}`]}>
          <Routes>
            <Route path="/s/:id" element={<SessionView />} />
            <Route path="/" element={<p>the network</p>} />
          </Routes>
        </MemoryRouter>,
      );
      await screen.findByRole('region', { name: 'Conversation' });
      return view;
    },
    emit: (event) => act(() => useOpenSession.getState().apply(event)),
    restore: () => {},
  };
  harness.restore = setApiForTests({ get: harness.get as never, post: harness.post as never, patch: harness.patch as never });
  return harness;
}

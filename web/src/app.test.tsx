import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, TOKEN_KEY, setApiForTests } from './api/client';
import { type SocketHandle, type SocketStatus, setSocketFactoryForTests } from './api/socket';
import { App, Shell } from './app';
import { liveSocket } from './state/live';
import { resetSessionsForTests, useSessions } from './state/sessions';
import { makeEntry } from './test-fixtures';

type FakeHandle = SocketHandle & { setStatus(status: SocketStatus): void; reconnect(): void };

function fakeSocket(): FakeHandle {
  let status: SocketStatus = 'connecting';
  let statusFns: Array<(s: SocketStatus) => void> = [];
  let reconnectFns: Array<() => void> = [];
  return {
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    status: () => status,
    retry: vi.fn(),
    close: vi.fn(),
    onStatus(fn) {
      statusFns = [...statusFns, fn];
      return () => {};
    },
    onReconnect(fn) {
      reconnectFns = [...reconnectFns, fn];
      return () => {};
    },
    setStatus(next) {
      status = next;
      statusFns.forEach((fn) => fn(next));
    },
    reconnect() {
      reconnectFns.forEach((fn) => fn());
    },
  };
}

describe('app shell', () => {
  let socket: FakeHandle;
  let restoreApi = () => {};
  const get = vi.fn();

  beforeEach(() => {
    resetSessionsForTests();
    sessionStorage.setItem(TOKEN_KEY, 'tok');
    socket = fakeSocket();
    setSocketFactoryForTests(() => socket);
    get.mockReset().mockResolvedValue([makeEntry({ title: 'Upload worker', attention: 'needs_you' })]);
    restoreApi = setApiForTests({ get: get as never });
  });
  afterEach(() => {
    liveSocket()?.close();
    setSocketFactoryForTests(null);
    restoreApi();
    sessionStorage.clear();
  });

  const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><Shell /></MemoryRouter>);

  it('asks for the launch link when the tab has no token', () => {
    sessionStorage.clear();
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Open Atrium from the link printed in your terminal' })).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('loads the index and routes / to the Network and /s/:id to the session', async () => {
    const { unmount } = renderAt('/');
    expect(await screen.findByText('Upload worker')).toBeInTheDocument();
    expect(document.title).toBe('(1) Atrium');
    unmount();
    const id = Object.keys(useSessions.getState().entries)[0]!;
    renderAt(`/s/${id}`);
    expect(await screen.findByRole('heading', { name: 'Upload worker' })).toBeInTheDocument();
  });

  it('shows the unreachable bar only while the socket is down, and Retry reconnects and refetches', async () => {
    renderAt('/');
    await screen.findByText('Upload worker');
    expect(screen.queryByRole('alert')).toBeNull();

    act(() => socket.setStatus('down'));
    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach Atrium's server. Showing the last data.");
    expect(screen.getByText('Upload worker')).toBeInTheDocument();

    get.mockClear();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(socket.retry).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledOnce();

    act(() => socket.setStatus('open'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refetches the index after a reconnect', async () => {
    renderAt('/');
    await screen.findByText('Upload worker');
    get.mockClear();
    await act(async () => socket.reconnect());
    expect(get).toHaveBeenCalledOnce();
  });

  it('falls back to the launch-link page when the server refuses the token', async () => {
    get.mockRejectedValue(new ApiError({ code: 'unauthorized', message: 'Bad token.', status: 401 }));
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Open Atrium from the link printed in your terminal' })).toBeInTheDocument();
  });

  it('explains an unknown address and links home', () => {
    renderAt('/nowhere');
    expect(screen.getByRole('heading', { name: 'Nothing at this address' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the Network' })).toHaveAttribute('href', '/');
  });
});

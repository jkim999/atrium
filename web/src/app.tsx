import { type ComponentType, Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Link, Route, Routes, useNavigate } from 'react-router-dom';
import { getToken } from './api/client';
import './app.css';
import { Network } from './network';
import { Pond } from './pond/Pond';
import { SessionView } from './session';
import { retryLive, startLive } from './state/live';
import { startNotifications } from './state/notify';
import { useSessions } from './state/sessions';
import { Banner } from './ui/Banner';
import { Palette } from './ui/Palette';
import { SessionMenu } from './ui/SessionMenu';
import { Shortcuts } from './ui/Shortcuts';

/* Registered in development only; the import is dropped from production builds. */
const DevKit: ComponentType | null = import.meta.env.DEV ? lazy(() => import('./dev/Kit')) : null;
const DevCanvasKinds: ComponentType | null = import.meta.env.DEV ? lazy(() => import('./dev/CanvasKinds')) : null;

/** A short run of line ending in the amber ring: the diagram's sign for "you are needed here". */
function LineMark() {
  return (
    <svg className="notice-page__mark" width="96" height="32" viewBox="0 0 96 32" aria-hidden="true">
      <path d="M2 24h34a4 4 0 0 0 4-4v-8a4 4 0 0 1 4-4h34" fill="none" stroke="var(--text-3)" strokeWidth="2" />
      <path d="M14 20v8M28 20v8M56 4v8" fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="84" cy="8" r="6" fill="var(--ground)" stroke="var(--amber)" strokeWidth="2.5" />
    </svg>
  );
}

/** Shown instead of the app when this tab holds no token, or the server refused the one it has. */
export function NoToken({ refused = false }: { refused?: boolean }) {
  return (
    <main className="notice-page">
      <LineMark />
      <h1>Open Atrium from the link printed in your terminal</h1>
      <p>
        {refused
          ? "Atrium's server did not accept this tab's key. Start Atrium again and open the fresh link it prints."
          : 'Atrium only answers a browser tab that arrives with its key. Start Atrium in a terminal and open the link it prints; the key stays in this tab and never leaves this machine.'}
      </p>
    </main>
  );
}

function NotFound() {
  return (
    <div className="notice-page">
      <h1>Nothing at this address</h1>
      <p>The link may be old, or the session it pointed to no longer has a transcript.</p>
      <Link to="/">Back to the Network</Link>
    </div>
  );
}

function Unreachable() {
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    setRetrying(true);
    void retryLive().finally(() => setRetrying(false));
  };
  return (
    <Banner tone="error" action={{ label: 'Retry', onClick: retry, loading: retrying }}>
      Can't reach Atrium's server. Showing the last data.
    </Banner>
  );
}

/** Banner plus routes. Needs a router above it; `App` provides one, tests use MemoryRouter. */
export function Shell() {
  const connection = useSessions((state) => state.connection);
  const refused = useSessions((state) => state.loadError?.status === 401);

  useEffect(() => startLive(), []);
  const navigate = useNavigate();
  useEffect(() => startNotifications((id) => navigate(`/s/${id}`)), [navigate]);

  if (refused) return <NoToken refused />;
  return (
    <div className="app" data-connection={connection}>
      <a className="skip-link" href="#main">Skip to content</a>
      {connection === 'down' && <Unreachable />}
      <main id="main" className="app__main" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Network />} />
          <Route path="/s/:id" element={<SessionView />} />
          <Route path="/pond" element={<Pond />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <Palette />
      <Shortcuts />
      <SessionMenu />
    </div>
  );
}

export function App() {
  const app = getToken() ? <Shell /> : <NoToken />;
  return (
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          {/* The kit needs no server and no token, so it sits outside the shell. */}
          {DevKit && <Route path="/dev/kit" element={<DevKit />} />}
          {DevCanvasKinds && <Route path="/dev/canvas-kinds" element={<DevCanvasKinds />} />}
          <Route path="*" element={app} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

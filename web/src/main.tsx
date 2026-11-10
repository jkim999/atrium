// Must be first: schemas are built as their modules load (see zod-config.ts).
import './zod-config';
import '@fontsource-variable/overpass';
import '@fontsource-variable/overpass-mono';
import '@fontsource-variable/stack-sans-text';
import '@fontsource-variable/stack-sans-headline';
import '@fontsource-variable/jetbrains-mono';
import './styles/tokens.css';
import './styles/tokens-graphite.css';
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { bootstrapToken } from './api/client';
import { App } from './app';
import { initTheme } from './state/prefs';

// Before anything renders: take the token out of the address bar (spec §9) and set the scheme.
bootstrapToken();
initTheme();

const host = document.getElementById('app');
if (!host) throw new Error('index.html is missing #app');
createRoot(host).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/**
 * Imported first by main.tsx. The server's CSP is `script-src 'self'` (no eval), and zod 4
 * probes `new Function` to compile fast parsers, which the browser reports as a CSP violation.
 * Jitless parsing never makes the probe. Must run before any schema is constructed.
 */
import { z } from 'zod';

z.config({ jitless: true });

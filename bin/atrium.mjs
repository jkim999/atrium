#!/usr/bin/env node
/**
 * Start Atrium from any directory. Run `npm link` once in this repository, then `atrium`.
 * It builds the page and starts the server exactly as `npm start` does here.
 */
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const child = spawn('npm', ['start', '--silent'], { cwd: root, stdio: 'inherit' });
child.on('error', (err) => {
  console.error(`atrium: could not run npm (${err.message})`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal === null ? 0 : 1)));
// Ctrl-C reaches npm through the terminal; these cover a signal sent to this process alone.
for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));

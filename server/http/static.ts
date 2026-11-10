import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import type { Hono } from 'hono';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8',
};

async function readIfFile(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null; // missing, a directory, or unreadable: treated as absent
  }
}

/** Serve the built web app with an SPA fallback. No token needed; the Host check still applies. */
export function registerStaticRoutes(app: Hono, webRoot: string): void {
  const root = resolve(webRoot);
  app.get('*', async (c) => {
    const path = c.req.path;
    if (path === '/ws' || path === '/api' || path.startsWith('/api/')) return c.notFound();
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return c.text('Bad request', 400);
    }
    const target = resolve(join(root, decoded));
    const inside = target === root || target.startsWith(root + sep);
    const file = inside && decoded !== '/' ? await readIfFile(target) : null;
    if (file !== null) {
      const immutable = decoded.startsWith('/assets/');
      return c.body(new Uint8Array(file), 200, {
        'Content-Type': TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
    }
    if (extname(decoded) !== '') return c.notFound(); // a missing asset must not turn into HTML
    const index = await readIfFile(join(root, 'index.html'));
    if (index === null) return c.text('Web app not built. Run: npm run build', 404);
    return c.body(new Uint8Array(index), 200, {
      'Content-Type': TYPES['.html'] as string,
      'Cache-Control': 'no-cache',
    });
  });
}

import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { checkRequest } from './auth';
import type { Sockets } from './ws';

function reject(socket: Duplex, status: string): void {
  socket.on('error', () => {});
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** Handle `Upgrade` on the HTTP server: only `/ws`, only with an allowed Host and Origin. */
export function attachUpgrade(server: Server, sockets: Sockets, port: number, dev: boolean): void {
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/ws') return reject(socket, '404 Not Found');
    const verdict = checkRequest({ host: req.headers.host, origin: req.headers.origin }, port, dev);
    if (verdict !== 'ok') return reject(socket, '403 Forbidden');
    sockets.handleUpgrade(req, socket, head);
  });
}

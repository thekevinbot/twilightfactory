import { createHash } from 'node:crypto';
import type { RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';

// Not an ESM import, which loads undici and slows the loop's start (#3659).
const { createServer } = process.getBuiltinModule('node:http');

export const LOOP_HOST = '127.0.0.1';
const FIRST_LOOP_PORT = 20_000;
const LOOP_PORTS = 10_000;

// From the socket's path, so each repository's loop keeps its port from one start to the next.
export const portFor = (socket: string) => FIRST_LOOP_PORT + (createHash('sha256').update(socket).digest().readUInt32BE(0) % LOOP_PORTS);

// Binds the port, or any free one while another program holds it. The loop's socket tells which.
export const listenPort = (port: number, handler: RequestListener) => {
  const server = createServer(handler);
  server.once('error', () => server.listen({ port: 0, host: LOOP_HOST }));
  server.listen({ port, host: LOOP_HOST });
  return {
    close: () => server.close(),
    port: () => (server.address() as AddressInfo | null)?.port,
  };
};

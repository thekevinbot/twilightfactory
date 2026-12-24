import { mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';

// Not an ESM import, which loads undici and slows each start (#3659).
const { createServer, request } = process.getBuiltinModule('node:http');

// POST /read?numbers=1,2: read those items, and everything polled, before answering. A GET asks only whether it runs.
export const serveSync = async (socket: string, read: (numbers: number[]) => Promise<void>) => {
  await mkdir(path.dirname(socket), { recursive: true });
  await unlink(socket).catch(() => undefined);
  const server = createServer((req, res) => {
    if (req.method === 'GET') {
      res.end();
      return;
    }
    const numbers = (new URL(req.url ?? '/', 'http://sync').searchParams.get('numbers') ?? '').split(',').filter(Boolean).map(Number);
    read(numbers).then(
      () => res.end(),
      () => res.end(),
    );
  });
  server.listen(socket);
  return () => server.close();
};

// A write's caller asks; with no sync listening, the sync reads it once it starts.
export const askSync = (socket: string, numbers: number[]) =>
  new Promise<void>(resolve => {
    const req = request({ socketPath: socket, method: 'POST', path: `/read?numbers=${numbers.join(',')}` }, res => {
      res.resume();
      res.on('end', () => resolve());
    });
    req.on('error', () => resolve());
    req.end();
  });

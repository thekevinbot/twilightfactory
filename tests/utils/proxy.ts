import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Mode, type Session, startProxy } from 'test-proxy';
import { afterAll } from 'vitest';

export const proxy = await startProxy({
  mode: (process.env.NETWORK ?? 'replay') as Mode,
  recordings: fileURLToPath(new URL('../docker/recordings', import.meta.url)),
});
afterAll(() => proxy.stop());

export const fixturePath = (fixture: string) => (path.isAbsolute(fixture) ? fixture : fileURLToPath(new URL(`../fixtures/${fixture}`, import.meta.url)));

// Each proxy env's fixture, so a loop started on that env answers from the same one.
export const sessionFixtures = new Map<string, string>();

export const proxyEnv = (fixture: string, log?: string) => {
  const { env } = proxy.session(fixturePath(fixture), log);
  sessionFixtures.set(env.HTTPS_PROXY ?? '', fixturePath(fixture));
  return env;
};

// Its fetch is undici's, typed as the global one specs pass to Octokit.
export const proxySession = (fixture: string) => proxy.session(fixturePath(fixture)) as unknown as Omit<Session, 'fetch'> & { fetch: typeof fetch };

export const requestLog = (log: string) => proxy.session(undefined, log).requests;

export const proxyRequests = async () => {
  const session = proxy.session();
  return { log: session.id, next: session.next };
};

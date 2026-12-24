import { execFile, spawn } from 'node:child_process';
import { appendFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { isLent } from './runtime-dir.ts';
import { served } from './serve.ts';

const run = promisify(execFile);

const spawnServer = (cwd: string, env: Record<string, string>) =>
  served(
    spawn('tf', ['review-server'], { cwd, env: { ...process.env, ...env } }),
    'tf review-server',
  );

const shared = new Map<string, ReturnType<typeof spawnServer>>();
process.on('exit', () => {
  for (const { stop } of started) {
    stop();
  }
});
const started: Awaited<ReturnType<typeof spawnServer>>[] = [];

// A server only passes requests on to its repository's loop, so one serves every loop this worker runs for that
// repository in the same folder, one after the other, as it serves Kevin while his loop restarts. Starting one takes over
// a second of CPU.
const sharedServer = async (cwd: string, env: Record<string, string>) => {
  // A test's own GitHub, which only its loop talks to.
  const { GH_TOKEN: _token, XDG_CONFIG_HOME: _config, ...rest } = env;
  const { stdout: origin } = await run('git', ['remote', 'get-url', 'origin'], {
    cwd,
  });
  const repo = /[^/]+\/[^/]+$/.exec(origin.trim())?.[0];
  const key = JSON.stringify([repo, rest]);
  const server = shared.get(key) ?? spawnServer(cwd, env);
  if (!shared.has(key)) {
    shared.set(key, server);
    started.push(await server);
  }
  const { url } = await server;
  return { url, stop: () => undefined };
};

// With no checkout given, one with no GitHub remote, so the site starts without tf's loop behind it.
export const serveWebPane = async ({
  cwd,
  env = {},
}: {
  cwd?: string;
  env?: Record<string, string>;
} = {}) => {
  const dir = cwd ?? (await mkdtemp(path.join(tmpdir(), 'tf-web-pane-')));
  if (!cwd) {
    await run('git', ['init', '-q'], { cwd: dir });
  }
  const settings = path.join(dir, '.twilightfactory.toml');
  const configured = (
    await readFile(settings, 'utf8').catch(() => '')
  ).includes('[review.server]');
  if (!configured) {
    await appendFile(settings, '\n[review.server]\nport = 0\n');
  }
  return !configured && isLent(env.XDG_RUNTIME_DIR)
    ? sharedServer(dir, env)
    : spawnServer(dir, env);
};

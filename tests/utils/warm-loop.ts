import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { until } from './delivery.ts';
import { idleGitHub } from './github.ts';
import { runLoop } from './loop.ts';
import { checkout } from './repo.ts';
import { seedStore } from './store.ts';

type Options = NonNullable<Parameters<typeof idleGitHub>[2]> & {
  // tf's own settings, such as how long a tick may take.
  env?: Record<string, string>;
  // The checkout's .twilightfactory.toml.
  config?: string;
};

const boot = async (
  repo: string,
  { env = {}, config, ...options }: Options = {},
) => {
  const { cwd, sha } = await checkout(repo);
  if (config) {
    await writeFile(path.join(cwd, '.twilightfactory.toml'), config);
  }
  const github = await idleGitHub(repo, sha, options);
  const loop = await runLoop(cwd, { ...github.env, ...env });
  const stop = async () => {
    loop.stop();
    await github.stop();
  };
  // Signed in, with every machine listening. Main's prints no tick until the sync is done.
  if (
    !(await until(() => /^tick: scheduled 1$/m.test(loop.output()), 30_000))
  ) {
    await stop();
    throw new Error(`tf did not start:\n${loop.output()}${loop.errors()}`);
  }
  const before = loop.output().length;
  return {
    cwd,
    sha,
    github,
    env: loop.env,
    starts: loop.starts,
    // Everything tf printed, from its start.
    log: loop.output,
    // What tf printed since the hook ended.
    output: () => loop.output().slice(before),
    // The sync's first read of GitHub ends with main's head and `files`, and tf acts on it.
    seed: (files: Record<string, unknown> = {}) =>
      seedStore(cwd, { 'main.json': { branch: 'main', sha }, ...files }),
    stop,
  };
};

// tf's loop started before each test in a checkout whose first sync isn't done, so the test's second goes to what tf
// does once `seed` ends it.
export const warmLoop = (repo: string, options?: Options) => {
  let booted: Awaited<ReturnType<typeof boot>> | undefined;
  beforeEach(async () => {
    booted = await boot(repo, options);
  }, 60_000);
  afterEach(async () => {
    await booted?.stop();
    booted = undefined;
  }, 60_000);
  return () => {
    if (!booted) {
      throw new Error('tf is not running');
    }
    return booted;
  };
};

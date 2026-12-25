import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { idleGitHub } from './github.ts';
import { runLoop } from './loop.ts';
import { checkout } from './repo.ts';
import { seedStore } from './store.ts';
import { until } from './until.ts';

type Options = NonNullable<Parameters<typeof idleGitHub>[2]> & {
  // tf's own settings, such as how long a tick may take.
  env?: Record<string, string>;
  // The checkout's .twilightfactory.toml.
  config?: string;
  // False leaves the agents tf asks for unstarted, as with no Claude Code open.
  answers?: boolean;
};

const boot = async (
  repo: string,
  { env = {}, config, answers = true, ...options }: Options = {},
) => {
  const { cwd, sha } = await checkout(repo);
  if (config) {
    await writeFile(path.join(cwd, '.twilightfactory.toml'), config);
  }
  const github = await idleGitHub(repo, sha, options);
  const loop = await runLoop(cwd, { ...github.env, ...env }, { answers });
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
    pid: loop.pid,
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

type Booted = Awaited<ReturnType<typeof boot>>;

const holding = (repo: string, options?: Options) => {
  let booted: Booted | undefined;
  return {
    start: async () => {
      booted = await boot(repo, options);
      return booted;
    },
    stop: async () => {
      await booted?.stop();
      booted = undefined;
    },
    current: () => {
      if (!booted) {
        throw new Error('tf is not running');
      }
      return booted;
    },
  };
};

// tf's loop started before each test in a checkout whose first sync isn't done, so the test's second goes to what tf
// does once `seed` ends it.
export const warmLoop = (repo: string, options?: Options) => {
  const { start, stop, current } = holding(repo, options);
  beforeEach(async () => {
    await start();
  }, 60_000);
  afterEach(stop, 60_000);
  return current;
};

// One loop for every test in the file, with its first sync ended by `ready` in the hook. For budgets, which time tf and
// leave nothing behind.
export const sharedLoop = (
  repo: string,
  ready: (tf: Booted) => unknown,
  options?: Options,
) => {
  const { start, stop, current } = holding(repo, options);
  beforeAll(async () => {
    await ready(await start());
  }, 60_000);
  afterAll(stop, 60_000);
  return current;
};

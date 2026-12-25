import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach } from 'vitest';
import { git, type trainCheckout, warmCheckout } from './train-git.ts';
import { idleGitHub } from './github.ts';
import { startedLoop } from './loop.ts';
import { mainRun, seedStore } from './store.ts';
import { whenDone } from './when-done.ts';
import { polled, until } from './until.ts';

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// One open pull request as the sync writes pull-requests/<n>.json.
export const openPull = (
  repo: string,
  number: number,
  head: string,
  headSha: string,
  fields: Record<string, unknown> = {},
) => ({
  number,
  nodeId: `PR_${number}`,
  title: `Pull request ${number}`,
  body: '',
  url: `https://github.com/${repo}/pull/${number}`,
  author: 'thekevinbot',
  head,
  base: 'main',
  headSha,
  state: 'open',
  draft: false,
  mergeable: 'mergeable',
  createdAt: '2026-12-14T00:00:00Z',
  updatedAt: '2026-12-14T00:00:00Z',
  autoMerge: false,
  labels: [],
  fixes: [],
  ...fields,
});

// Main's rulesets as the sync copies them, already requiring the train's check, so tf has none to write.
export const trainRules = {
  'rulesets.json': [
    {
      id: 1,
      name: 'main',
      target: 'branch',
      source_type: 'Repository',
      enforcement: 'active',
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
      rules: [
        {
          type: 'pull_request',
          parameters: { allowed_merge_methods: ['merge'] },
        },
        {
          type: 'required_status_checks',
          parameters: {
            strict_required_status_checks_policy: false,
            required_status_checks: [{ context: 'Train tests' }],
          },
        },
      ],
    },
  ],
};

// One train-tests.yml run on `branch` at `sha`, as the sync writes runs/<id>.json.
export const trainRun = (
  repo: string,
  id: number,
  branch: string,
  sha: string,
  fields: Record<string, unknown> = {},
) => ({
  id,
  workflow: 'train-tests.yml',
  name: 'Train tests',
  title: 'Train tests',
  event: 'pull_request',
  branch,
  sha,
  status: 'completed',
  conclusion: 'success',
  attempt: 1,
  pullRequests: [],
  createdAt: '2026-12-14T00:00:00Z',
  startedAt: '2026-12-14T00:00:00Z',
  updatedAt: '2026-12-14T00:05:00Z',
  url: `https://github.com/${repo}/actions/runs/${id}`,
  ...fields,
});

const lines = (output: () => string, line: RegExp) =>
  output().match(line)?.length ?? 0;
const looks = (output: () => string) => lines(output, /^tick: train \d+$/gm);

// Resolves once the loop has printed `count` train ticks, or after `ms`, those that did nothing before the first sync
// among them.
export const trainLooks = (output: () => string, count: number, ms?: number) =>
  polled(
    () => looks(output),
    seen => seen >= count,
    ms,
  );

// The line of the first tick that had a synced store to look at.
export const LOOKED = /(?<!^unsynced: train\n)^tick: train \d+$/m;

// The same for ticks after the first sync. A store seeded file by file sets off one before its sync.json is in.
export const trainTicks = (output: () => string, count: number, ms?: number) =>
  polled(
    () => looks(output) - lines(output, /^unsynced: train$/gm),
    seen => seen >= count,
    ms,
  );

// Resolves once the loop has said how its first pull of main went, or after `ms`.
const pulled = async (output: () => string, ms: number) => {
  await until(() => output().includes('did not pull main'), ms);
};

// The train harness's store as the sync leaves it for `checkout`: main passed, and `pulls` open with their heads and merge states.
export const trainStore = (
  { main, repo }: Checkout,
  pulls: {
    number: number;
    head: string;
    sha: string;
    mergeable?: string;
    body?: string;
  }[],
) => ({
  ...trainRules,
  'main.json': { branch: 'main', sha: main },
  'runs/1.json': mainRun(1, main),
  [`statuses/${main}.json`]: { sha: main, statuses: [] },
  ...Object.fromEntries(
    pulls.map(({ number, head, sha, mergeable = 'MERGEABLE', body = '' }) => [
      `pull-requests/${number}.json`,
      openPull(repo, number, head, sha, {
        body,
        autoMerge: head === 'train',
        mergeable: mergeable.toLowerCase(),
      }),
    ]),
  ),
  'merge-states.json': {
    pullRequests: pulls.map(({ number, sha, mergeable = 'MERGEABLE' }) => ({
      number,
      head: sha,
      mergeable,
      mergeStateStatus: 'CLEAN',
    })),
  },
});

// Changes what GitHub answers before tf reads the store.
type Answer = (
  github: Awaited<ReturnType<typeof idleGitHub>>,
) => Promise<unknown>;

const boot = async (
  { cwd, main, repo }: Pick<Checkout, 'cwd' | 'main' | 'repo'>,
  {
    answers,
    refreshMs,
    env = {},
    answer,
  }: {
    answers?: boolean | undefined;
    refreshMs?: number | undefined;
    env?: Record<string, string>;
    answer?: Answer | undefined;
  } = {},
) => {
  const github = await idleGitHub(repo, main);
  await answer?.(github);
  const loop = await startedLoop(
    cwd,
    {
      ...github.env,
      ...(refreshMs ? { TF_REFRESH_MS: String(refreshMs) } : {}),
      ...env,
    },
    { answers },
  );
  whenDone(async () => {
    loop.stop();
    await github.stop();
  });
  return { github, loop };
};

// Before each test, starts tf in a checkout whose first sync isn't done, where it waits. The test's trainCheckout and
// startTrain take it, so the test's second goes to what tf does and not to tf starting (#3396).
interface Warm extends Awaited<ReturnType<typeof boot>> {
  merge: 'main' | 'train';
  // How often it ticks with nothing new, when not the default.
  refreshMs?: number | undefined;
}
const warmLoops = new Map<string, Warm>();
export const warmTrain = (
  repo: string,
  {
    merge = 'train',
    refreshMs,
    env,
    onMain,
  }: Partial<Pick<Warm, 'merge' | 'refreshMs'>> & {
    // Commits on main before tf starts.
    onMain?: (cwd: string) => void;
    // tf's own settings, such as how long a tick may take.
    env?: Record<string, string>;
  } = {},
) => {
  let waiting: { cwd: string; env: Record<string, string> } | undefined;
  beforeEach(async () => {
    const checkout = await warmCheckout(repo);
    if (merge === 'main') {
      await writeFile(
        path.join(checkout.cwd, '.twilightfactory.toml'),
        'merge = "main"\n',
      );
    }
    if (onMain) {
      onMain(checkout.cwd);
      git(checkout.cwd, 'push', '-q', 'origin', 'HEAD:main');
      git(checkout.cwd, 'fetch', '-q', 'origin');
      checkout.main = git(checkout.cwd, 'rev-parse', 'HEAD');
    }
    const booted = await boot(checkout, { refreshMs, ...(env ? { env } : {}) });
    warmLoops.set(checkout.cwd, { ...booted, merge, refreshMs });
    waiting = { cwd: checkout.cwd, env: booted.loop.env };
    // Its first tick finds no sync and does nothing.
    await trainLooks(booted.loop.output, 1, 30_000);
    // Its first pull of main, which finds none to track here, would otherwise land in the test's own checkout setup.
    await pulled(booted.loop.output, 30_000);
  }, 60_000);
  // The checkout and environment of the loop now waiting, for a later hook to start a review server beside it.
  return () => waiting;
};

// The loop waiting in `cwd`, for a test to use once. One that can't be used is stopped.
export const takeWarm = (cwd: string, usable: (warm: Warm) => boolean) => {
  const warm = warmLoops.get(cwd);
  warmLoops.delete(cwd);
  if (warm && !usable(warm)) {
    warm.loop.stop();
    return;
  }
  return warm;
};

// tf's loop on `checkout` with `files` in its store, GitHub answering only writes. `answers` needs a loop of its own.
export const startTrain = async (
  checkout: Checkout,
  files: Record<string, unknown>,
  { answers, answer }: { answers?: boolean; answer?: Answer } = {},
) => {
  const waiting = takeWarm(checkout.cwd, () => answers === undefined);
  // What a warm loop printed while it waited isn't the test's.
  const before = waiting?.loop.output().length ?? 0;
  if (waiting) {
    await answer?.(waiting.github);
  }
  await seedStore(checkout.cwd, files);
  const { github, loop } =
    waiting ?? (await boot(checkout, { answers, answer }));
  const pullWrites = async () =>
    (await github.writes()).filter(write => /\/pulls(?:\/\d+)?$/.test(write));
  return {
    github,
    env: loop.env,
    output: () => loop.output().slice(before),
    starts: loop.starts,
    errors: loop.errors,
    pullWrites,
    stop: loop.stop,
  };
};

export const feeder = (
  checkout: Checkout,
  number: number,
  mergeable?: string,
) => ({
  number,
  head: `issue-${number}`,
  sha: checkout.heads.get(number) ?? '',
  ...(mergeable ? { mergeable } : {}),
});

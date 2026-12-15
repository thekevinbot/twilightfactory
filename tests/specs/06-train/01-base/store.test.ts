/** The train machine reads its pull requests, their merge states and train runs from the sync's copy of GitHub, never from tf's own reads (#3386, #3396). */
import { describe, expect, onTestFinished, test } from 'vitest';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import {
  openPull,
  pushCommit,
  pushTrain,
  trainCheckout,
  trainRules,
  trainRun,
  trainTicks,
} from '../../../utils/train.ts';

const repo = 'acme/widgets';
const TRAIN_PR = 40;

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// The store as the sync leaves it for `checkout`: main passed, and `pulls` open with their heads and merge states.
const store = (
  { main }: Checkout,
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
    pulls.map(({ number, head, sha, body = '' }) => [
      `pull-requests/${number}.json`,
      openPull(repo, number, head, sha, { body, autoMerge: head === 'train' }),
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

// tf's loop on `checkout` with `files` in its store, GitHub answering only writes.
const start = async (checkout: Checkout, files: Record<string, unknown>) => {
  const github = await idleGitHub(repo, checkout.main);
  await seedStore(checkout.cwd, files);
  const loop = await runLoop(checkout.cwd, github.env);
  onTestFinished(async () => {
    loop.stop();
    await github.stop();
  });
  const pullWrites = async () =>
    (await github.writes()).filter(write => /\/pulls(?:\/\d+)?$/.test(write));
  return {
    github,
    env: loop.env,
    output: loop.output,
    errors: loop.errors,
    pullWrites,
  };
};

const feeder = (checkout: Checkout, number: number, mergeable?: string) => ({
  number,
  head: `issue-${number}`,
  sha: checkout.heads.get(number) ?? '',
  ...(mergeable ? { mergeable } : {}),
});

describe('A pull request waiting for a train', () => {
  /** The store says pull request 12 merges cleanly, so tf builds a train with it and pushes it to origin. */
  test('It builds a train from a pull request only the store lists', async () => {
    const checkout = await trainCheckout(repo, [12]);
    await start(checkout, store(checkout, [feeder(checkout, 12)]));
    const deadline = Date.now() + 900;
    while (checkout.branch('train') === '' && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    expect(checkout.branch('train')).not.toBe('');
  });

  /** The store says pull request 12 conflicts with main, so its agent resolves it first and no train is built (#1799, #2379). */
  test('It builds and opens no train when no pull request can ride one', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { output, pullWrites } = await start(
      checkout,
      store(checkout, [feeder(checkout, 12, 'CONFLICTING')]),
    );
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe('');
    expect(await pullWrites()).toEqual([]);
  });
});

describe('A feeder that conflicts with another feeder', () => {
  /**
   * A failed train with no riders whose body lists its one feeder as left out is left alone: tf reads the body from
   * the store, sees nothing new, and neither moves `train` nor rewrites the body (#2053, #2379).
   */
  test('It does not rebuild a failed train for a feeder its last build left out', async () => {
    const checkout = await trainCheckout(repo, [15], { clash: [15] });
    const main = await pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'clash.txt',
    );
    const moved = { ...checkout, main };
    const train = pushTrain(checkout.cwd, main, new Map());
    const left = feeder(checkout, 15);
    const body = `Left out, as they don't merge cleanly:\n- #15 at ${left.sha}`;
    const { output, pullWrites } = await start(moved, {
      ...store(moved, [
        left,
        { number: TRAIN_PR, head: 'train', sha: train, body },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        conclusion: 'failure',
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });
});

describe('A feeder pushed mid-train', () => {
  /** A rider's new head waits for the next train: `train` stays where it is while its run is in progress (#1799, #2379). */
  test('It leaves the train alone while its run is in progress when a rider pushes', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const train = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const pushed = await pushCommit(
      checkout.cwd,
      checkout.heads.get(15) ?? '',
      'refs/pull/15/head',
      'pr-15.txt',
    );
    const { output, pullWrites } = await start(checkout, {
      ...store(checkout, [
        feeder(checkout, 12),
        { number: 15, head: 'issue-15', sha: pushed },
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });
});

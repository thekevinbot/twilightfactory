/**
 * While main fails, every train built on that main is suspect: its result says nothing about its riders. tf cancels
 * those trains' runs, drops their splits, and starts no new train until the fixer's change lands. Trains built before
 * main broke run on (#3542, #2462). Main's failure and its fixer come from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { mainRun } from '../../../utils/store.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import {
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const TRAIN_PR = 40;

// Main's tests failed at `sha`, and tf's fixer for it is open.
const failingAt = (sha: string) => ({
  'runs/1.json': mainRun(1, sha, { conclusion: 'failure' }),
  'issues/14.json': {
    number: 14,
    title: `main fails at ${sha.slice(0, 7)}`,
    body: `tests.yml run 1 on main failed at ${sha}: https://github.com/${repo}/actions/runs/1`,
    state: 'open',
    labels: ['red'],
    author: 'thekevinbot',
    url: `https://github.com/${repo}/issues/14`,
    createdAt: '2026-12-14T00:10:00Z',
  },
});

const running = (id: number, branch: string, sha: string) => ({
  [`runs/${id}.json`]: trainRun(repo, id, branch, sha, {
    status: 'in_progress',
    conclusion: null,
  }),
});

const cancelled = (writes: string[], id: number) =>
  writes.filter(write => write.endsWith(`/actions/runs/${id}/cancel`));

// `branch` with #12 and #15 on it.
const built = (branch: string) => async () => {
  const checkout = await trainCheckout(repo, [12, 15]);
  const { cwd, main, heads } = checkout;
  return { checkout, sha: pushTrain(cwd, main, heads, branch) };
};

/** A train, a split and waiting pull requests, each beside a failing main and its open fixer (#3542). */
describe('Under merge = train, while main fails', () => {
  /** Built on the failing main, with #12 and #15. */
  describe('A train', () => {
    const both = given(built('train'));

    /** The train built on the failing commit tests nothing useful, so its run is cancelled and nothing rebuilds it yet. */
    test('It cancels the run of a train built on the failing main and leaves the train as it is', async () => {
      const { checkout, sha: train } = both();
      const { output, github } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: TRAIN_PR, head: 'train', sha: train },
        ]),
        ...running(9, 'train', train),
        ...failingAt(checkout.main),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(cancelled(await github.writes(), 9)).toHaveLength(1);
      expect(checkout.branch('train')).toBe(train);
      expect(checkout.otherTrains()).toEqual([]);
    });
  });

  /** Built on the failing main, with #12 and #15. */
  describe('A split', () => {
    const both = given(built('split-39-a'));

    /** A split built on the failing main is dropped: its run cancelled and its branch deleted, so its pull requests rejoin a train later. */
    test('It cancels and drops a split built on the failing main', async () => {
      const { checkout, sha: split } = both();
      const { output, github } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: TRAIN_PR, head: 'split-39-a', sha: split },
        ]),
        ...running(9, 'split-39-a', split),
        ...failingAt(checkout.main),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(cancelled(await github.writes(), 9)).toHaveLength(1);
      expect(checkout.branch('split-39-a')).toBe('');
      expect(checkout.branch('train')).toBe('');
    });
  });

  /** Built on the main before the one that fails, with #12. */
  describe('An older train', () => {
    const before = given(async () => {
      const checkout = await trainCheckout(repo, [12]);
      const { cwd, heads } = checkout;
      const train = pushTrain(cwd, checkout.main, heads);
      const main = pushCommit(
        cwd,
        checkout.main,
        'refs/heads/main',
        'broken.txt',
      );
      return { checkout: { ...checkout, main }, train };
    });

    /** A train built before main broke was tested on a good main, so its run goes on (#2462). */
    test('It leaves the run of a train built before main broke', async () => {
      const { checkout, train } = before();
      const { output, github } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          { number: TRAIN_PR, head: 'train', sha: train },
        ]),
        ...running(9, 'train', train),
        ...failingAt(checkout.main),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(cancelled(await github.writes(), 9)).toEqual([]);
      expect(checkout.branch('train')).toBe(train);
    });
  });

  /** #12 waits, with no train out. */
  describe('A waiting pull request', () => {
    const waiting = given(() => trainCheckout(repo, [12]));

    /** No new train starts until the fixer's change lands: one built now would sit on the failing main. */
    test('It builds no train for waiting pull requests', async () => {
      const checkout = waiting();
      const { output, pullWrites } = await startTrain(checkout, {
        ...trainStore(checkout, [feeder(checkout, 12)]),
        ...failingAt(checkout.main),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(checkout.branch('train')).toBe('');
      expect(checkout.otherTrains()).toEqual([]);
      expect(await pullWrites()).toEqual([]);
    });
  });

  /** #12 waits, and main has moved on from the commit that failed. */
  describe('A later main', () => {
    const fixed = given(async () => {
      const checkout = await trainCheckout(repo, [12]);
      const { cwd, main } = checkout;
      const later = pushCommit(cwd, main, 'refs/heads/main', 'later.txt');
      return { checkout, later };
    });

    /**
     * A later run on main passed while the fixer is still open, so main no longer fails and the train goes again. The
     * fixer rides its own fork either way (#3650).
     */
    test('It builds a train once a run on a later main passes, while the red issue is still open', async () => {
      const { checkout, later } = fixed();
      await startTrain(checkout, {
        ...trainStore(checkout, [feeder(checkout, 12)]),
        ...failingAt(checkout.main),
        'main.json': { branch: 'main', sha: later },
        [`statuses/${later}.json`]: { sha: later, statuses: [] },
        'runs/2.json': mainRun(2, later, {
          createdAt: '2026-12-14T01:00:00Z',
          startedAt: '2026-12-14T01:00:00Z',
          updatedAt: '2026-12-14T01:05:00Z',
        }),
      });
      expect(await checkout.pushed('train')).not.toBe('');
    });
  });
});

/** A queued train run in the sync's copy holds back every train run tf would start (#2330, #3387). */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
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
const queued = { status: 'queued', conclusion: null };

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// Train `name` of `pulls`, pushed on main.
const push = ({ cwd, main, heads }: Checkout, pulls: number[], name: string) =>
  pushTrain(
    cwd,
    main,
    new Map(pulls.map(pull => [pull, heads.get(pull) ?? ''])),
    name,
  );

/**
 * tf starts no more train runs than the runners can take (#2330, #2379). A train run the store shows queued, waiting for
 * a runner, means they are full: until it gets one, tf builds, rebuilds, splits and starts no train.
 */
describe('A train run waiting for a runner', () => {
  /** #12 and #15 rode the failed train, and `train-2` has #20. */
  describe('A failed train beside it', () => {
    const failed = given(async () => {
      const checkout = await trainCheckout(repo, [12, 15, 20]);
      return {
        checkout,
        other: push(checkout, [20], 'train-2'),
        train: push(checkout, [12, 15], 'train'),
      };
    });

    /** A failed train of two would split into two fix trains. While `train-2`'s run is queued, tf leaves it as it is. */
    test('It does not split a failed train of two while another train run is queued', async () => {
      const { checkout, train, other } = failed();
      const { output, pullWrites } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          feeder(checkout, 20),
          { number: TRAIN_PR, head: 'train', sha: train },
          { number: 42, head: 'train-2', sha: other },
        ]),
        'runs/2.json': trainRun(repo, 2, 'train', train, {
          conclusion: 'failure',
        }),
        'runs/3.json': trainRun(repo, 3, 'train-2', other, queued),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(checkout.otherTrains()).toEqual(['train-2']);
      expect(checkout.branch('train')).toBe(train);
      expect(await pullWrites()).toEqual([]);
    });
  });

  /** `train-2` has #20, and #12 waits. */
  describe('A new pull request beside it', () => {
    const waiting = given(async () => {
      const checkout = await trainCheckout(repo, [12, 20]);
      return { checkout, other: push(checkout, [20], 'train-2') };
    });

    /** With no train open, a new pull request would get one. While `train-2`'s run is queued, tf builds none. */
    test("It builds no train for a new pull request while another train's run is queued", async () => {
      const { checkout, other } = waiting();
      const { output, pullWrites } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 20),
          { number: 42, head: 'train-2', sha: other },
        ]),
        'runs/3.json': trainRun(repo, 3, 'train-2', other, queued),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(checkout.branch('train')).toBe('');
      expect(await pullWrites()).toEqual([]);
    });
  });

  /** The regular train has #12, and three more were pushed an hour ago. */
  describe('Pull requests waiting behind it', () => {
    const late = given(async () => {
      const checkout = await trainCheckout(repo, [12, 21, 22, 23], {
        committed: new Date(Date.now() - 60 * 60_000),
      });
      return { checkout, train: push(checkout, [12], 'train') };
    });

    /** Pull requests waiting over 30 minutes start a next train (#2217, #2618), but not while the train's own run is queued. */
    test('It starts no next train for pull requests waiting over 30 minutes while the train run is queued', async () => {
      const { checkout, train } = late();
      const { output, pullWrites } = await startTrain(checkout, {
        ...trainStore(checkout, [
          ...[12, 21, 22, 23].map(number => feeder(checkout, number)),
          { number: TRAIN_PR, head: 'train', sha: train },
        ]),
        'runs/2.json': trainRun(repo, 2, 'train', train, queued),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(checkout.otherTrains()).toEqual([]);
      expect(checkout.branch('train')).toBe(train);
      expect(await pullWrites()).toEqual([]);
    });
  });

  /** #12 and #15 ride a half each, and main has moved since. */
  describe('A half beside it', () => {
    const conflicting = given(async () => {
      const checkout = await trainCheckout(repo, [12, 15]);
      const behind = push(checkout, [12], 'split-40-a');
      const other = push(checkout, [15], 'split-40-b');
      const { cwd } = checkout;
      const main = pushCommit(
        cwd,
        checkout.main,
        'refs/heads/main',
        'later.txt',
      );
      return { checkout: { ...checkout, main }, behind, other };
    });

    /** A fix train that conflicts with main would be rebuilt, starting its run again (#2462); while another run queues, it waits. */
    test('It does not rebuild a fix train that conflicts with main while another train run is queued', async () => {
      const { checkout, behind, other } = conflicting();
      const { output } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          {
            number: 41,
            head: 'split-40-a',
            sha: behind,
            mergeable: 'CONFLICTING',
          },
          { number: 42, head: 'split-40-b', sha: other },
        ]),
        'runs/9.json': trainRun(repo, 9, 'split-40-a', behind),
        'runs/10.json': trainRun(repo, 10, 'split-40-b', other, queued),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect(checkout.branch('split-40-a')).toBe(behind);
    });
  });
});

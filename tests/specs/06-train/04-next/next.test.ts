/**
 * Pull requests waiting over 30 minutes behind a train in flight start a train of their own (#2217, #2618), named
 * `train-2` (#2580), built on main, and listing only what it carries (#2721). The train in flight and its run are left
 * alone (#2379). Read from the sync's copy of GitHub (#3396), against a bare origin on disk.
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pullAt, pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import {
  commitsOn,
  openedPulls,
  ridersOn,
} from '../../../utils/train-outcome.ts';
import { polled } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// A checkout with each of `pulls` open, committed that many minutes ago, and #12 on `train`, whose run is in progress.
const trainInFlight = (
  pulls: [pull: number, minutes: number][],
  clash: number[] = [],
) =>
  given(async () => {
    const [, minutes = 0] = pulls[0] ?? [];
    const checkout = await trainCheckout(repo, [12, ...clash], {
      clash,
      committed: new Date(Date.now() - minutes * 60_000),
    });
    for (const [pull, ago] of pulls) {
      if (!clash.includes(pull)) {
        checkout.heads.set(
          pull,
          pullAt(checkout.cwd, checkout.main, pull, ago),
        );
      }
    }
    const { cwd, main, heads } = checkout;
    const riders = new Map([[12, heads.get(12) ?? '']]);
    return { checkout, train: pushTrain(cwd, main, riders) };
  });

// Starts tf's loop on it. Resolves with the pull requests tf opened once it has opened one, or with none after the wait.
const behindTrain = async ({
  checkout,
  train,
}: {
  checkout: Checkout;
  train: string;
}) => {
  const { github } = await startTrain(checkout, {
    ...trainStore(checkout, [
      ...[...checkout.heads.keys()].map(number => feeder(checkout, number)),
      { number: 40, head: 'train', sha: train },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', train, {
      status: 'in_progress',
      conclusion: null,
    }),
  });
  return polled(
    () => openedPulls(github),
    opened => opened.length > 0,
  );
};

/** The next train, for pull requests that waited over 30 minutes behind the one in flight. */
describe('Pull requests waiting behind a train in flight', () => {
  /** Three of them, each an hour old. */
  describe('Three from an hour ago', () => {
    const inFlight = trainInFlight([
      [13, 60],
      [14, 60],
      [15, 60],
    ]);

    /**
     * A second regular train, started for the pull requests waiting over 30 minutes, is `train-2`: the lowest free
     * number. Nothing failed, so nothing in its name says "fix" (#2580).
     */
    test('start train-2, titled "Train 2", carrying them all', async () => {
      const { checkout, train } = inFlight();
      const opened = await behindTrain(inFlight());
      expect(opened.map(({ head, title }) => [head, title])).toEqual([
        ['train-2', 'Train 2'],
      ]);
      expect(checkout.otherTrains()).toEqual(['train-2']);
      expect(ridersOn(checkout, 'train-2')).toEqual([13, 14, 15]);
      expect(checkout.branch('train')).toBe(train);
    });
  });

  /** Two that edit the same file. */
  describe('Two that conflict with each other', () => {
    const inFlight = trainInFlight(
      [
        [13, 60],
        [14, 60],
      ],
      [13, 14],
    );

    /**
     * train-2 takes #13 alone. Its pull request lists what it carries, so nobody reads #14 as aboard (#2721).
     */
    test("leave the one train-2 couldn't merge out of its pull request's body", async () => {
      const opened = await behindTrain(inFlight());
      expect(ridersOn(inFlight().checkout, 'train-2')).toEqual([13]);
      expect(opened[0]?.body).toContain('#13');
      expect(opened[0]?.body).not.toContain('#14');
    });
  });

  /** Five, of which three have waited over 30 minutes. */
  describe('Five, the oldest from 35 minutes ago', () => {
    const inFlight = trainInFlight([
      [15, 35],
      [17, 33],
      [19, 31],
      [21, 28],
      [23, 26],
    ]);

    /**
     * Once the oldest of five has waited over 30 minutes, one train starts that carries all five, built on main with
     * its own pull request into main, while `train` and its run are untouched (#2379, #2217, #2618).
     */
    test('start one train-2 on main that carries all five', async () => {
      const { checkout, train } = inFlight();
      const opened = await behindTrain(inFlight());
      expect(ridersOn(checkout, 'train-2')).toEqual([15, 17, 19, 21, 23]);
      expect(commitsOn(checkout.origin, 'train-2')).toContain(checkout.main);
      expect(opened).toContainEqual(
        expect.objectContaining({ head: 'train-2', base: 'main' }),
      );
      expect(checkout.otherTrains()).toEqual(['train-2']);
      expect(checkout.branch('train')).toBe(train);
    });
  });

  /** One, an hour old. */
  describe('One from an hour ago', () => {
    const inFlight = trainInFlight([[15, 60]]);

    /** It starts a train on its own, not held back by a long train run (#2379, #2217). */
    test('starts train-2 by itself', async () => {
      const { checkout, train } = inFlight();
      const opened = await behindTrain(inFlight());
      expect(ridersOn(checkout, 'train-2')).toEqual([15]);
      expect(commitsOn(checkout.origin, 'train-2')).toContain(checkout.main);
      expect(opened).toContainEqual(
        expect.objectContaining({ head: 'train-2', base: 'main' }),
      );
      expect(checkout.branch('train')).toBe(train);
    });
  });
});

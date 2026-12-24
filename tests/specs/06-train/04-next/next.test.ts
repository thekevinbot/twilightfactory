/**
 * Pull requests waiting over 30 minutes behind a train in flight start a train of their own (#2217, #2618), named
 * `train-2` (#2580), built on main, and listing only what it carries (#2721). The train in flight and its run are left
 * alone (#2379). Read from the sync's copy of GitHub (#3396), against a bare origin on disk.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  git,
  pullAt,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const WAIT_MS = 800;

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// A checkout with each of `pulls` open, committed that many minutes ago, and #12 on `train`, whose run is in progress. Made
// in a hook, as a slow runner needs most of a second for its commits.
const trainInFlight = (
  pulls: [pull: number, minutes: number][],
  clash: number[] = [],
) => {
  let made: { checkout: Checkout; train: string } | undefined;
  beforeEach(async () => {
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
    made = {
      checkout,
      train: pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']])),
    };
  }, 60_000);
  return () => {
    if (!made) {
      throw new Error('the hook made no checkout');
    }
    return made;
  };
};

// Starts tf's loop on it. Resolves once tf opened train-2's pull request, with its head and title and body, or with none
// after the wait. `carried` is every commit on train-2.
const behindTrain = async ({
  checkout,
  train,
}: {
  checkout: Checkout;
  train: string;
}) => {
  const { heads } = checkout;
  const { github } = await startTrain(checkout, {
    ...trainStore(checkout, [
      ...[...heads.keys()].map(number => feeder(checkout, number)),
      { number: 40, head: 'train', sha: train },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', train, {
      status: 'in_progress',
      conclusion: null,
    }),
  });
  const opened = async () =>
    (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/pulls`),
      )
      .map(({ body }) => JSON.parse(body));
  await until(async () => (await opened()).length > 0, WAIT_MS);
  const carried = checkout.branch('train-2')
    ? git(checkout.origin, 'rev-list', 'refs/heads/train-2').split('\n')
    : [];
  return {
    opened: await opened(),
    carried,
    carries: (pull: number) => carried.includes(heads.get(pull) ?? 'none'),
  };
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
      const { opened, carries } = await behindTrain(inFlight());
      expect(opened.map(({ head, title }) => [head, title])).toEqual([
        ['train-2', 'Train 2'],
      ]);
      expect(checkout.otherTrains()).toEqual(['train-2']);
      expect([13, 14, 15].map(carries)).toEqual([true, true, true]);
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
      const { opened, carries } = await behindTrain(inFlight());
      expect([carries(13), carries(14)]).toEqual([true, false]);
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
      const { opened, carried, carries } = await behindTrain(inFlight());
      expect([15, 17, 19, 21, 23, 12].map(carries)).toEqual([
        true,
        true,
        true,
        true,
        true,
        false,
      ]);
      expect(carried).toContain(checkout.main);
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
      const { opened, carried, carries } = await behindTrain(inFlight());
      expect([carries(15), carries(12)]).toEqual([true, false]);
      expect(carried).toContain(checkout.main);
      expect(opened).toContainEqual(
        expect.objectContaining({ head: 'train-2', base: 'main' }),
      );
      expect(checkout.branch('train')).toBe(train);
    });
  });
});

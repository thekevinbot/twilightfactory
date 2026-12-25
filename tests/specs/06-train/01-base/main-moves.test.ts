/** Trains when main moves under them, read from the sync's copy of GitHub (#2379, #3386). */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { seedStore } from '../../../utils/store.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import {
  land,
  pullAt,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { commitsOn, rebuilt, ridersOn } from '../../../utils/train-outcome.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const TRAIN_PR = 40;
const running = { status: 'in_progress', conclusion: null };

// `branch` with #12 and #15 on it, then a commit on main.
const behind = (branch: string) => async () => {
  const checkout = await trainCheckout(repo, [12, 15]);
  const { cwd, heads } = checkout;
  const sha = pushTrain(cwd, checkout.main, heads, branch);
  const main = pushCommit(cwd, checkout.main, 'refs/heads/main', 'main.txt');
  return { checkout: { ...checkout, main }, sha };
};

/** Main moves while `train` is out with #12 and #15 (#2379). */
describe('The regular train when main moves', () => {
  const left = given(behind('train'));

  /**
   * Rebuilding `train` mid-run would cancel its run, so tf leaves it alone behind main while it runs. Main requires its
   * check but not up to date, so once the run passes auto-merge lands it as it is: main moving alone rebuilds nothing (#2462).
   */
  test('It leaves the regular train alone behind main while its run is in progress, and after the run passes', async () => {
    const { checkout, sha: train } = left();
    const { output, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, running),
    });
    const ticks = await trainTicks(output, 1);
    expect(checkout.branch('train')).toBe(train);
    seedStore(checkout.cwd, {
      'runs/2.json': trainRun(repo, 2, 'train', train),
    });
    expect(await trainTicks(output, ticks + 1)).toBeGreaterThan(ticks);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });

  /**
   * A train behind main that GitHub marks as conflicting can't land, but rebuilding it mid-run would still cancel its
   * run. tf leaves it until the run ends, then rebuilds it on the new main with its riders (#2379, #2462).
   */
  test('It leaves a conflicting regular train alone while its run is in progress, then rebuilds it on the new main once the run fails', async () => {
    const { checkout, sha: train } = left();
    const { output } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        {
          number: TRAIN_PR,
          head: 'train',
          sha: train,
          mergeable: 'CONFLICTING',
        },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, running),
    });
    await trainTicks(output, 1);
    expect(checkout.branch('train')).toBe(train);
    seedStore(checkout.cwd, {
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'completed',
        conclusion: 'failure',
      }),
    });
    await rebuilt(checkout, 'train', train);
    expect(commitsOn(checkout.origin, 'train')).toContain(checkout.main);
    expect(ridersOn(checkout, 'train')).toEqual([12, 15]);
  });
});

/** Each fix train that lands moves main under the others (#2320). */
describe('A fix train when main moves', () => {
  /** #12 and #15 ride it. */
  describe('One of its own', () => {
    const left = given(behind('train-2'));

    /**
     * When one fix train lands, every other fix train falls behind main, here `train-2`. Rebuilding one mid-run would
     * cancel its run, so tf leaves it until the run ends; one GitHub marks as conflicting is then rebuilt on the new main
     * (#2379, #2320, #2462).
     */
    test('It leaves a conflicting fix train alone while its run is in progress, then rebuilds it on the new main once the run ends', async () => {
      const { checkout, sha: fixTrain } = left();
      const { output } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          {
            number: 50,
            head: 'train-2',
            sha: fixTrain,
            mergeable: 'CONFLICTING',
          },
        ]),
        'runs/2.json': trainRun(repo, 2, 'train-2', fixTrain, running),
      });
      await trainTicks(output, 1);
      expect(checkout.branch('train-2')).toBe(fixTrain);
      seedStore(checkout.cwd, {
        'runs/2.json': trainRun(repo, 2, 'train-2', fixTrain, {
          status: 'completed',
          conclusion: 'success',
        }),
      });
      await rebuilt(checkout, 'train-2', fixTrain);
      expect(commitsOn(checkout.origin, 'train-2')).toContain(checkout.main);
      expect(ridersOn(checkout, 'train-2')).toEqual([12, 15]);
      expect(checkout.branch('train')).toBe('');
    });
  });

  /** The halves of failed train #40, #12 on `split-40-a` and #15 on `split-40-b`, the first landed. */
  describe('One beside another that landed', () => {
    const halves = given(async () => {
      const checkout = await trainCheckout(repo, [12, 15]);
      const { cwd, main, heads } = checkout;
      const half = (pull: number, name: string) =>
        pushTrain(cwd, main, new Map([[pull, heads.get(pull) ?? '']]), name);
      const landed = half(12, 'split-40-a');
      const testing = half(15, 'split-40-b');
      const message = 'Merge pull request #50 from thekevinbot/split-40-a';
      return {
        checkout: { ...checkout, main: land(cwd, landed, message) },
        testing,
      };
    });

    /**
     * `split-40-a` landing moves main to include its member while `split-40-b` is mid-run. The other keeps its run and
     * branch; the landed one's branch is deleted, and its member, now on main, rides no train again (#2320).
     */
    test('It keeps a fix train mid-run when another lands, and deletes the landed one without rebuilding its members', async () => {
      const { checkout, testing } = halves();
      const { output, pullWrites } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 15),
          { number: 51, head: 'split-40-b', sha: testing },
        ]),
        'runs/3.json': trainRun(repo, 3, 'split-40-b', testing, running),
      });
      await until(() => checkout.branch('split-40-a') === '');
      await trainTicks(output, 1);
      expect(checkout.branch('split-40-a')).toBe('');
      expect(checkout.branch('split-40-b')).toBe(testing);
      expect(checkout.branch('train')).toBe('');
      expect(checkout.branch('main')).toBe(checkout.main);
      expect(await pullWrites()).toEqual([]);
    });
  });
});

/** #12 rides a train whose run is in progress, and more pull requests open behind it (#2217, #2618). */
describe('Pull requests behind a train in flight', () => {
  // The train of #12 alone, with `waiting` pushed so many minutes ago.
  const inFlight = (waiting: (readonly [number, number])[]) => async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd, main, heads } = checkout;
    const train = pushTrain(cwd, main, heads);
    for (const [pull, ago] of waiting) {
      heads.set(pull, pullAt(cwd, main, pull, ago));
    }
    return { checkout, train };
  };

  /** #15 is new. */
  describe('One', () => {
    const one = given(inFlight([[15, 0]]));

    /** A pull request opened while the train tests waits for the next train: one that has waited a moment starts nothing (#2217). */
    test('It leaves the train in flight alone and starts no other train for one new pull request that has just arrived', async () => {
      const { checkout, train } = one();
      const { output, pullWrites } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: TRAIN_PR, head: 'train', sha: train },
        ]),
        'runs/2.json': trainRun(repo, 2, 'train', train, running),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect([checkout.branch('train'), checkout.otherTrains()]).toEqual([
        train,
        [],
      ]);
      expect(await pullWrites()).toEqual([]);
    });
  });

  /** The newest came 2 minutes ago, the oldest 10. */
  describe('Five', () => {
    const five = given(
      inFlight([
        [15, 10],
        [17, 8],
        [19, 6],
        [21, 4],
        [23, 2],
      ]),
    );

    /** Five pull requests opened within the last 10 minutes start no other train: they wait for the one in flight (#2618). */
    test('It starts no other train for five pull requests opened within 10 minutes behind the train in flight', async () => {
      const { checkout, train } = five();
      const { output, pullWrites } = await startTrain(checkout, {
        ...trainStore(checkout, [
          ...[...checkout.heads.keys()].map(number => feeder(checkout, number)),
          { number: TRAIN_PR, head: 'train', sha: train },
        ]),
        'runs/2.json': trainRun(repo, 2, 'train', train, running),
      });
      expect(await trainTicks(output, 1)).toBeGreaterThan(0);
      expect([checkout.branch('train'), checkout.otherTrains()]).toEqual([
        train,
        [],
      ]);
      expect(await pullWrites()).toEqual([]);
    });
  });
});

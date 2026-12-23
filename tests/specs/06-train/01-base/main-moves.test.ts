/** Trains when main moves under them, read from the sync's copy of GitHub (#2379, #3386). */
import { describe, expect, test } from 'vitest';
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
  git,
  land,
  pullAt,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const TRAIN_PR = 40;
const running = { status: 'in_progress', conclusion: null };

const contains = (origin: string, sha: string, ref: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, ref);
    return true;
  } catch {
    return false;
  }
};

// Origin's `name` once tf has pushed it away from `from`, or `from` after `ms`.
const movedFrom = async (
  branch: (name: string) => string,
  name: string,
  from: string,
  ms: number,
) => {
  const deadline = Date.now() + ms;
  while (branch(name) === from && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
  return branch(name);
};

/** What tf does to trains when main moves under them, and to pull requests waiting behind a train in flight (#2379). */
describe('Trains when main moves', () => {
  /**
   * Rebuilding `train` mid-run would cancel its run, so tf leaves it alone behind main while it runs. Main requires its
   * check but not up to date, so once the run passes auto-merge lands it as it is: main moving alone rebuilds nothing (#2462).
   */
  test('It leaves the regular train alone behind main while its run is in progress, and after the run passes', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const train = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const main = await pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'main.txt',
    );
    const moved = { ...checkout, main };
    const { output, pullWrites } = await startTrain(moved, {
      ...trainStore(moved, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    const ticks = await trainTicks(output, 1, 400);
    expect(checkout.branch('train')).toBe(train);
    await seedStore(checkout.cwd, {
      'runs/2.json': trainRun(repo, 2, 'train', train),
    });
    expect(await trainTicks(output, ticks + 1, 400)).toBeGreaterThan(ticks);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });

  /**
   * `split-40-a` landing moves main to include its member while `split-40-b` is mid-run. The other keeps its run and
   * branch; the landed one's branch is deleted, and its member, now on main, rides no train again (#2320).
   */
  test('It keeps a fix train mid-run when another lands, and deletes the landed one without rebuilding its members', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const landed = pushTrain(
      cwd,
      main,
      new Map([[12, heads.get(12) ?? '']]),
      'split-40-a',
    );
    const testing = pushTrain(
      cwd,
      main,
      new Map([[15, heads.get(15) ?? '']]),
      'split-40-b',
    );
    const newMain = land(
      cwd,
      landed,
      'Merge pull request #50 from thekevinbot/split-40-a',
    );
    const moved = { ...checkout, main: newMain };
    const { output, pullWrites } = await startTrain(moved, {
      ...trainStore(moved, [
        feeder(checkout, 15),
        { number: 51, head: 'split-40-b', sha: testing },
      ]),
      'runs/3.json': trainRun(repo, 3, 'split-40-b', testing, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    const deadline = Date.now() + 800;
    while (checkout.branch('split-40-a') !== '' && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    await trainTicks(output, 1, 100);
    expect(checkout.branch('split-40-a')).toBe('');
    expect(checkout.branch('split-40-b')).toBe(testing);
    expect(checkout.branch('train')).toBe('');
    expect(checkout.branch('main')).toBe(newMain);
    expect(await pullWrites()).toEqual([]);
  });

  /** A pull request opened while the train tests waits for the next train: one that has waited a moment starts nothing (#2217). */
  test('It leaves the train in flight alone and starts no other train for one new pull request that has just arrived', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const train = pushTrain(
      checkout.cwd,
      checkout.main,
      new Map([[12, checkout.heads.get(12) ?? '']]),
    );
    const { output, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect([checkout.branch('train'), checkout.otherTrains()]).toEqual([
      train,
      [],
    ]);
    expect(await pullWrites()).toEqual([]);
  });

  /** Five pull requests opened within the last 10 minutes start no other train: they wait for the one in flight (#2618). */
  test('It starts no other train for five pull requests opened within 10 minutes behind the train in flight', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd, main, heads } = checkout;
    for (const [pull, ago] of [
      [15, 10],
      [17, 8],
      [19, 6],
      [21, 4],
      [23, 2],
    ] as const) {
      heads.set(pull, await pullAt(cwd, main, pull, ago));
    }
    const train = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
    const { output, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, [
        ...[...heads.keys()].map(number => feeder(checkout, number)),
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect([checkout.branch('train'), checkout.otherTrains()]).toEqual([
      train,
      [],
    ]);
    expect(await pullWrites()).toEqual([]);
  });

  /**
   * A train behind main that GitHub marks as conflicting can't land, but rebuilding it mid-run would still cancel its
   * run. tf leaves it until the run ends, then rebuilds it on the new main with its riders (#2379, #2462).
   */
  test('It leaves a conflicting regular train alone while its run is in progress, then rebuilds it on the new main once the run fails', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const train = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const main = await pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'main.txt',
    );
    const moved = { ...checkout, main };
    const { output } = await startTrain(moved, {
      ...trainStore(moved, [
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
    await trainTicks(output, 1, 400);
    expect(checkout.branch('train')).toBe(train);
    await seedStore(checkout.cwd, {
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'completed',
        conclusion: 'failure',
      }),
    });
    const rebuilt = await movedFrom(checkout.branch, 'train', train, 800);
    expect(
      [main, ...checkout.heads.values()].map(sha =>
        contains(checkout.origin, sha, rebuilt),
      ),
    ).toEqual([true, true, true]);
  });

  /**
   * When one fix train lands, every other fix train falls behind main, here `train-2`. Rebuilding one mid-run would
   * cancel its run, so tf leaves it until the run ends; one GitHub marks as conflicting is then rebuilt on the new main
   * (#2379, #2320, #2462).
   */
  test('It leaves a conflicting fix train alone while its run is in progress, then rebuilds it on the new main once the run ends', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const fixTrain = pushTrain(
      checkout.cwd,
      checkout.main,
      checkout.heads,
      'train-2',
    );
    const main = await pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'main.txt',
    );
    const moved = { ...checkout, main };
    const { output } = await startTrain(moved, {
      ...trainStore(moved, [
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
    await trainTicks(output, 1, 400);
    expect(checkout.branch('train-2')).toBe(fixTrain);
    await seedStore(checkout.cwd, {
      'runs/2.json': trainRun(repo, 2, 'train-2', fixTrain, {
        status: 'completed',
        conclusion: 'success',
      }),
    });
    const rebuilt = await movedFrom(checkout.branch, 'train-2', fixTrain, 800);
    expect(
      [main, ...checkout.heads.values()].map(sha =>
        contains(checkout.origin, sha, rebuilt),
      ),
    ).toEqual([true, true, true]);
    expect(checkout.branch('train')).toBe('');
  });
});

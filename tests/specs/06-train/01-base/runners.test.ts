/** A queued train run in the sync's copy holds back every train run tf would start (#2330, #3387). */
import { describe, expect, test } from 'vitest';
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

/**
 * tf starts no more train runs than the runners can take (#2330, #2379). A train run the store shows queued, waiting for
 * a runner, means they are full: until it gets one, tf builds, rebuilds, splits and starts no train.
 */
describe('A train run waiting for a runner', () => {
  /** A failed train of two would split into two fix trains. While `train-2`'s run is queued, tf leaves it as it is. */
  test('It does not split a failed train of two while another train run is queued', async () => {
    const checkout = await trainCheckout(repo, [12, 15, 20]);
    const { cwd, main, heads } = checkout;
    const fixTrain = pushTrain(
      cwd,
      main,
      new Map([[20, heads.get(20) ?? '']]),
      'train-2',
    );
    const train = pushTrain(
      cwd,
      main,
      new Map([...heads].filter(([pull]) => pull !== 20)),
    );
    const { output, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        feeder(checkout, 20),
        { number: TRAIN_PR, head: 'train', sha: train },
        { number: 42, head: 'train-2', sha: fixTrain },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        conclusion: 'failure',
      }),
      'runs/3.json': trainRun(repo, 3, 'train-2', fixTrain, {
        status: 'queued',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.otherTrains()).toEqual(['train-2']);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });

  /** With no train open, a new pull request would get one. While `train-2`'s run is queued, tf builds none. */
  test("It builds no train for a new pull request while another train's run is queued", async () => {
    const checkout = await trainCheckout(repo, [12, 20]);
    const { cwd, main, heads } = checkout;
    const fixTrain = pushTrain(
      cwd,
      main,
      new Map([[20, heads.get(20) ?? '']]),
      'train-2',
    );
    const { output, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 20),
        { number: 42, head: 'train-2', sha: fixTrain },
      ]),
      'runs/3.json': trainRun(repo, 3, 'train-2', fixTrain, {
        status: 'queued',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe('');
    expect(await pullWrites()).toEqual([]);
  });

  /** Pull requests waiting over 30 minutes start a next train (#2217, #2618), but not while the train's own run is queued. */
  test('It starts no next train for pull requests waiting over 30 minutes while the train run is queued', async () => {
    const committed = new Date(Date.now() - 60 * 60_000);
    const checkout = await trainCheckout(repo, [12, 21, 22, 23], { committed });
    const { cwd, main, heads } = checkout;
    const train = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
    const { output, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, [
        ...[12, 21, 22, 23].map(number => feeder(checkout, number)),
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'queued',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.otherTrains()).toEqual([]);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });

  /** A fix train that conflicts with main would be rebuilt, starting its run again (#2462); while another run queues, it waits. */
  test('It does not rebuild a fix train that conflicts with main while another train run is queued', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const only = (pull: number) => new Map([[pull, heads.get(pull) ?? '']]);
    const behind = pushTrain(cwd, main, only(12), 'split-40-a');
    const queued = pushTrain(cwd, main, only(15), 'split-40-b');
    const moved = {
      ...checkout,
      main: await pushCommit(cwd, main, 'refs/heads/main', 'later.txt'),
    };
    const { output } = await startTrain(moved, {
      ...trainStore(moved, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        {
          number: 41,
          head: 'split-40-a',
          sha: behind,
          mergeable: 'CONFLICTING',
        },
        { number: 42, head: 'split-40-b', sha: queued },
      ]),
      'runs/9.json': trainRun(repo, 9, 'split-40-a', behind),
      'runs/10.json': trainRun(repo, 10, 'split-40-b', queued, {
        status: 'queued',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('split-40-a')).toBe(behind);
  });
});

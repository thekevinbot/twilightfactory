/**
 * tf stores nothing, so a tf killed and started again mid-train derives the same train from git and the sync's copy of
 * GitHub and leaves it be (#2379, #3396).
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { runLoop } from '../../../utils/loop.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const TRAIN_PR = 40;

/** One tf builds the train and is killed, and a second starts in the same checkout (#2379). */
describe('tf restarting mid-train', () => {
  let checkout: Awaited<ReturnType<typeof trainCheckout>>;
  let train: string;
  let first: Awaited<ReturnType<typeof startTrain>>;
  let second: Awaited<ReturnType<typeof runLoop>>;
  // One tf ticks on the train and is killed, and another starts in its place.
  beforeEach(async () => {
    checkout = await trainCheckout(repo, [12, 15]);
    train = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    first = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    await trainTicks(first.output, 1, 30_000);
    first.stop();
    second = await runLoop(checkout.cwd, first.github.env);
    await trainTicks(second.output, 1, 30_000);
  }, 60_000);
  afterEach(() => second.stop());

  /** With the train's run in progress, the second tf finds the train the first built and waits on its run. */
  test('A tf started again while the train tests neither rebuilds the train nor writes to its pull requests', async () => {
    for (const { output } of [first, second]) {
      expect(output()).toMatch(/^tick: train \d+$/m);
    }
    expect(checkout.branch('train')).toBe(train);
    expect(checkout.otherTrains()).toEqual([]);
    expect(await first.github.writes()).toEqual([]);
  });
});

/**
 * tf stores nothing, so a tf killed and started again mid-train derives the same train from git and the sync's copy of
 * GitHub and leaves it be (#2379, #3396).
 */
import { describe, expect, onTestFinished, test } from 'vitest';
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

describe('tf restarting mid-train', () => {
  /** With the train's run in progress, the second tf finds the train the first built and waits on its run. */
  test('A tf started again while the train tests neither rebuilds the train nor writes to its pull requests', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const train = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const first = await startTrain(checkout, {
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
    expect(await trainTicks(first.output, 1, 500)).toBeGreaterThan(0);
    first.stop();
    const second = await runLoop(checkout.cwd, first.github.env);
    onTestFinished(second.stop);
    expect(await trainTicks(second.output, 1, 500)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe(train);
    expect(checkout.otherTrains()).toEqual([]);
    expect(await first.github.writes()).toEqual([]);
  });
});

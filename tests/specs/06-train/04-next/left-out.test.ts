/**
 * A pull request a second train left out, because it conflicts with another of that train's pull requests, is not kept
 * off the trains (#2721). Seen 2026-12-10: train-fix-2682 was asked for 15 pull requests and merged 11, and the 4 left
 * out rode no train after it, though each merged cleanly onto main. Read from the sync's copy of GitHub (#3396).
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
import { land, pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { rebuilt, ridersOn } from '../../../utils/train-outcome.ts';

const repo = 'acme/widgets';
warmTrain(repo);

/** What tf does with a pull request a second train couldn't merge (#2721). */
describe('A pull request left out of a second train', () => {
  const leftOut = given(async () => {
    const checkout = await trainCheckout(repo, [12, 13, 14], {
      clash: [13, 14],
      committed: new Date(Date.now() - 60 * 60_000),
    });
    const { cwd, heads } = checkout;
    const only = (pull: number) => new Map([[pull, heads.get(pull) ?? '']]);
    const train = pushTrain(cwd, checkout.main, only(12), 'train');
    const main = land(cwd, train, 'Merge pull request #40 from acme/train');
    const second = pushTrain(cwd, main, only(13), 'train-2');
    return { checkout: { ...checkout, main }, train, second };
  });

  /**
   * #12's train landed. #13 and #14 waited an hour and conflict with each other, so train-2 took #13 alone and is
   * testing. #14 merges onto main and was never on train-2, so the next regular train carries it.
   */
  test('It rides the next regular train', async () => {
    const { checkout, train, second } = leftOut();
    await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 13),
        feeder(checkout, 14),
        { number: 41, head: 'train-2', sha: second },
      ]),
      'runs/10.json': trainRun(repo, 10, 'train-2', second, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    await rebuilt(checkout, 'train', train);
    // #12 landed, so it is on main and on every train since.
    expect(ridersOn(checkout, 'train')).toEqual([12, 14]);
  });
});

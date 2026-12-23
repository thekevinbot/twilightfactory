/**
 * tf's first read of GitHub stores pull requests one by one, so for a moment a fix train is stored and its members are
 * not. A train must not act on that part of the picture (#3396). Read from the sync's copy of GitHub, against a bare
 * origin on disk.
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';
warmTrain(repo, { refreshMs: 100 });

/** The first read is still going when tf looks at the trains (#3396). */
describe('While tf still reads GitHub for the first time', () => {
  /**
   * A fix train with no open members is deleted, which closes its pull request (#2051). One whose members are only not
   * read yet looks the same, so tf leaves every train alone until the read has ended. Here the fix train failed, so once
   * its members are stored tf splits it (#3396).
   */
  test('It keeps a fix train whose members are not read yet, and splits it once they are', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const sha = pushTrain(cwd, main, heads, 'split-40-a');
    const fixTrain = { number: 41, head: 'split-40-a', sha };
    const run = trainRun(repo, 9, 'split-40-a', sha, { conclusion: 'failure' });
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [fixTrain]),
      'runs/9.json': run,
      'sync.json': { syncedAt: null },
    });
    const next = (await trainTicks(loop.output, 0, 0)) + 2;
    expect(await trainTicks(loop.output, next, 500)).toBeGreaterThanOrEqual(
      next,
    );
    expect(checkout.branch('split-40-a')).toBe(sha);
    await seedStore(
      cwd,
      trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        fixTrain,
      ]),
    );
    expect(await checkout.pushed('split-40-aa', 400)).not.toBe('');
  });
});

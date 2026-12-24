/**
 * tf's first read of GitHub stores pull requests one by one, so for a moment a fix train is stored and its members are
 * not. A train must not act on that part of the picture (#3396). Read from the sync's copy of GitHub, against a bare
 * origin on disk.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainLooks,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';
warmTrain(repo, { refreshMs: 100 });

/** The first read is still going when tf looks at the trains: it has stored a failed fix train and none of its members (#3396). */
describe('While tf still reads GitHub for the first time', () => {
  let checkout: Awaited<ReturnType<typeof trainCheckout>>;
  let fixTrain: { number: number; head: string; sha: string };
  beforeEach(async () => {
    checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const head = 'split-40-a';
    const sha = pushTrain(cwd, main, heads, head);
    fixTrain = { number: 41, head, sha };
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [fixTrain]),
      'runs/9.json': trainRun(repo, 9, head, sha, { conclusion: 'failure' }),
      'sync.json': { syncedAt: null },
    });
    // Two ticks, so at least one began with the fix train stored.
    const next = (await trainLooks(loop.output, 0, 0)) + 2;
    if ((await trainLooks(loop.output, next, 30_000)) < next) {
      throw new Error('tf did not look at the trains');
    }
  }, 60_000);

  /**
   * A fix train with no open members is deleted, which closes its pull request (#2051). One whose members are only not
   * read yet looks the same, so tf leaves every train alone until the read has ended. Here the fix train failed, so once
   * its members are stored tf splits it (#3396).
   */
  test('It keeps a fix train whose members are not read yet, and splits it once they are', async () => {
    expect(checkout.branch(fixTrain.head)).toBe(fixTrain.sha);
    await seedStore(
      checkout.cwd,
      trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        fixTrain,
      ]),
    );
    expect(await checkout.pushed('split-40-aa', 900)).not.toBe('');
  });
});

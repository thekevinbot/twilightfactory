/** The halves of a failed train between tf opening their pull requests and the sync reading them (#2273, #3396). */
import { beforeEach, describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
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
warmTrain(repo, { refreshMs: 100 });

/** Train #40 of #12 and #15 failed and main moved. tf has pushed both halves and opened their pull requests. */
describe('Halves the sync has not read yet', () => {
  let checkout: Awaited<ReturnType<typeof trainCheckout>>;
  let loop: Awaited<ReturnType<typeof startTrain>>;
  const opened = async () =>
    (await loop.github.writes()).filter(
      write => write.startsWith('POST') && write.endsWith('/pulls'),
    );
  beforeEach(async () => {
    checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, heads } = checkout;
    const sha = pushTrain(cwd, checkout.main, heads);
    const main = pushCommit(cwd, checkout.main, 'refs/heads/main', 'later.txt');
    const now = { ...checkout, main };
    loop = await startTrain(now, {
      ...trainStore(now, [
        feeder(now, 12),
        feeder(now, 15),
        { number: 40, head: 'train', sha },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', sha, { conclusion: 'failure' }),
    });
    await until(async () => (await opened()).length === 2, 30_000);
  }, 60_000);

  /**
   * With main moved, a half without main in it looks like a held culprit main has moved past, and tf deletes those. The
   * sync takes a while to read a pull request tf just opened, so tf must know of its own at once and keep both halves
   * (#2273, #3396).
   */
  test('It keeps both on its next ticks, once main has moved', async () => {
    const next = (await trainTicks(loop.output, 0, 0)) + 2;
    expect(await trainTicks(loop.output, next, 800)).toBeGreaterThanOrEqual(
      next,
    );
    expect(await opened()).toHaveLength(2);
    expect(checkout.branch('split-40-a')).not.toBe('');
    expect(checkout.branch('split-40-b')).not.toBe('');
  });
});

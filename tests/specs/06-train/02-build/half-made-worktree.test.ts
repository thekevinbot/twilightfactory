/**
 * tf builds the two halves of a failed train side by side, each in a worktree of its own. While git makes a worktree,
 * any other git command that lists the repository's worktrees fails on the half-made one (#3396).
 */
import { beforeEach, expect, test } from 'vitest';
import { slowGit } from '../../../utils/slow-git.ts';
import {
  feeder,
  LOOKED,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter } from '../../../utils/until.ts';

const repo = 'acme/widgets';

warmTrain(repo, { env: { PATH: slowGit('add') } });

const start = async () => {
  const checkout = await trainCheckout(repo, [18, 21]);
  const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
  const { output } = await startTrain(checkout, {
    ...trainStore(checkout, [
      feeder(checkout, 18),
      feeder(checkout, 21),
      { number: 40, head: 'train', sha },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', sha, { conclusion: 'failure' }),
  });
  return {
    checkout,
    output,
    settled: await settledAfter(output, LOOKED, 10_000),
  };
};
let at: Awaited<ReturnType<typeof start>>;
// The slowed git takes half of a test's second by itself.
beforeEach(async () => {
  at = await start();
}, 60_000);

/** One half failed, the pane showed git's error, and that half's tests started only after tf's next look (#3396). */
test('Both halves of failed train #40 start, with no error shown, though git is slow to make the first worktree', () => {
  const { checkout, output, settled } = at;
  expect(settled).toBe(true);
  expect(output()).not.toContain('tf: train:');
  expect([
    checkout.branch('split-40-a') !== '',
    checkout.branch('split-40-b') !== '',
  ]).toEqual([true, true]);
});

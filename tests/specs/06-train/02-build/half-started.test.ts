/**
 * A failed train splits into two halves, and starting one can fail, as when GitHub refuses a request. tf's next look
 * then finds a train with one half started. The pull request on that half is being tested already, so only the other
 * still needs a fix train (#1805, #2580, #3396).
 */
import { expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import {
  feeder,
  LOOKED,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { openedPulls, ridersOn } from '../../../utils/train-outcome.ts';
import { settledAfter } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const halfStarted = given(async () => {
  const checkout = await trainCheckout(repo, [18, 21]);
  const { cwd, main, heads } = checkout;
  const lower = new Map([[18, heads.get(18) ?? '']]);
  return {
    checkout,
    half: pushTrain(cwd, main, lower, 'split-40-a'),
    sha: pushTrain(cwd, main, heads),
  };
});

/**
 * tf split the whole train again, so #18 rode two fix trains at once and its tests ran twice. Now it starts one for #21
 * alone (#3396).
 */
test('It starts a fix train for #21 alone once #18 of failed train #40 is on split-40-a', async () => {
  const { checkout, half, sha } = halfStarted();
  const { github, output } = await startTrain(checkout, {
    ...trainStore(checkout, [
      feeder(checkout, 18),
      feeder(checkout, 21),
      { number: 40, head: 'train', sha },
      { number: 41, head: 'split-40-a', sha: half },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', sha, {
      conclusion: 'failure',
    }),
  });
  expect(await checkout.pushed('split-40-2-a')).not.toBe('');
  expect(await settledAfter(output, LOOKED)).toBe(true);
  const opened = await openedPulls(github);
  expect(opened.map(({ head }) => head)).toEqual(['split-40-2-a']);
  expect(ridersOn(checkout, 'split-40-2-a')).toEqual([21]);
});

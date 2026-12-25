/**
 * A pull request that keeps conflicting with main: it has merged main in once and conflicts again. A newer pull request
 * that would conflict with it waits for it rather than landing first and making it conflict once more, while one that
 * wouldn't rides the train (#2844). Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import {
  feeder,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  pushCommit,
  pushMerge,
  trainCheckout,
} from '../../../utils/train-git.ts';
import {
  commitsOn,
  openedPulls,
  ridersOn,
} from '../../../utils/train-outcome.ts';
import { polled } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

/** #12 merged main in and conflicts with main again. Newer #15 changes the same file as #12; newer #18 another. */
describe('A pull request that keeps conflicting with main', () => {
  const conflicted = given(async () => {
    const checkout = await trainCheckout(repo, [12], { clash: [12] });
    const { cwd, heads } = checkout;
    const commit = (base: string, ref: string, file: string) =>
      pushCommit(cwd, base, ref, file);
    const between = commit(checkout.main, 'refs/heads/main', 'between.txt');
    heads.set(
      12,
      pushMerge(cwd, {
        ref: 'refs/pull/12/head',
        base: heads.get(12) ?? '',
        head: between,
      }),
    );
    const main = commit(between, 'refs/heads/main', 'clash.txt');
    heads.set(15, commit(main, 'refs/pull/15/head', 'clash.txt'));
    heads.set(18, commit(main, 'refs/pull/18/head', 'pr-18.txt'));
    return { ...checkout, main };
  });

  /** The train goes with #18 alone, and its pull request names no #15. */
  test('It holds a newer clashing pull request off the train while an older one that merged main in conflicts', async () => {
    const checkout = conflicted();
    const { github } = await startTrain(
      checkout,
      trainStore(checkout, [
        feeder(checkout, 12, 'CONFLICTING'),
        feeder(checkout, 15),
        feeder(checkout, 18),
      ]),
    );
    const train = await checkout.pushed('train');
    expect(commitsOn(checkout.origin, train).has(checkout.main)).toBe(true);
    expect(ridersOn(checkout, train)).toEqual([18]);
    const opened = await polled(
      () => openedPulls(github),
      pulls => pulls.length > 0,
    );
    expect(opened).toMatchObject([{ head: 'train' }]);
    expect(opened[0]?.body).not.toContain('#15');
  });
});

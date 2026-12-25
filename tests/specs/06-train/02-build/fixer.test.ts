/**
 * The fixer's pull request skips the regular train. When main fails, tf files a `red` issue and its agent's pull
 * request fixes main, so it must not wait behind a train in flight or ride with others that could fail it. tf tests it
 * on its own, as a fork, and lands it as soon as its tests pass (#2465). Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { autoMerged } from '../../../utils/delivery.ts';
import { given } from '../../../utils/given.ts';
import { seedStore } from '../../../utils/store.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import {
  openedPulls,
  rebuilt,
  ridersOn,
} from '../../../utils/train-outcome.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// Issue #14 is the fixer's `red` issue; pull request #15, from its branch issue-14, is the fixer's pull request.
const fixer = (checkout: Checkout) => ({
  number: 15,
  head: 'issue-14',
  sha: checkout.heads.get(15) ?? '',
});

const redIssue = {
  'issues/14.json': {
    number: 14,
    title: 'main fails at 1234567',
    body: 'tests.yml run 9 on main failed',
    state: 'open',
    labels: ['red'],
    author: 'thekevinbot',
    url: `https://github.com/${repo}/issues/14`,
    createdAt: '2026-12-14T00:10:00Z',
  },
};

/** A fixer's pull request under trains (#2465). */
describe("Under merge = train, the fixer's pull request", () => {
  // A train of #12 alone is on origin. It is in flight once the store lists its pull request.
  const open = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const twelve = new Map([[12, heads.get(12) ?? '']]);
    return { checkout, train: pushTrain(cwd, main, twelve) };
  });

  /**
   * A train in flight leaves `train` alone, so any other pull request waits for it. The fixer's doesn't: it gets a fork
   * of its own on main at once, whose pull request into main lands it when its run passes.
   */
  test('gets a fork of its own with auto-merge on while a train is in flight, and the train is left alone', async () => {
    const { checkout, train } = open();
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        fixer(checkout),
        { number: 40, head: 'train', sha: train },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
      ...redIssue,
    });
    await until(async () => autoMerged(await github.requests()));
    expect(await openedPulls(github)).toMatchObject([
      { head: 'fork-15', base: 'main' },
    ]);
    expect(autoMerged(await github.requests())).toBe(true);
    expect(ridersOn(checkout, 'fork-15')).toEqual([15]);
    expect(checkout.branch('train')).toBe(train);
  });

  /** With no train open, the next train is built without the fixer's pull request, which is tested on its own. */
  test('stays off the regular train built beside it', async () => {
    const { checkout, train } = open();
    const pulls = [feeder(checkout, 12), fixer(checkout)];
    await startTrain(checkout, {
      ...trainStore(checkout, pulls),
      ...redIssue,
    });
    // A tick starts one action's runs, so the train comes on the tick after the sync sees the fork's pull request.
    await until(() => checkout.branch('fork-15') !== '');
    await seedStore(
      checkout.cwd,
      trainStore(checkout, [
        ...pulls,
        { number: 41, head: 'fork-15', sha: checkout.branch('fork-15') },
      ]),
    );
    await rebuilt(checkout, 'train', train);
    expect(ridersOn(checkout, 'train')).toEqual([12]);
    expect(ridersOn(checkout, 'fork-15')).toEqual([15]);
  });
});

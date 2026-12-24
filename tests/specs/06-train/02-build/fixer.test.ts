/**
 * The fixer's pull request skips the regular train. When main fails, tf files a `red` issue and its agent's pull
 * request fixes main, so it must not wait behind a train in flight or ride with others that could fail it. tf tests it
 * on its own, as a fork, and lands it as soon as its tests pass (#2465). Read from the sync's copy of GitHub (#3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { autoMerged } from '../../../utils/delivery.ts';
import { seedStore } from '../../../utils/store.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const WAIT_MS = 800;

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

const holds = (checkout: Checkout, branch: string, pull: number) => {
  try {
    git(
      checkout.origin,
      'merge-base',
      '--is-ancestor',
      checkout.heads.get(pull) ?? '',
      `refs/heads/${branch}`,
    );
    return true;
  } catch {
    return false;
  }
};

/** A fixer's pull request under trains (#2465). */
describe("Under merge = train, the fixer's pull request", () => {
  let checkout: Checkout;

  beforeEach(async () => {
    checkout = await trainCheckout(repo, [12, 15]);
  }, 60_000);

  /**
   * A train in flight leaves `train` alone, so any other pull request waits for it. The fixer's doesn't: it gets a fork
   * of its own on main at once, whose pull request into main lands it when its run passes.
   */
  test('gets a fork of its own with auto-merge on while a train is in flight, and the train is left alone', async () => {
    const train = pushTrain(
      checkout.cwd,
      checkout.main,
      new Map([[12, checkout.heads.get(12) ?? '']]),
    );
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
    await until(async () => autoMerged(await github.requests()), WAIT_MS);
    const opened = (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/pulls`),
      )
      .map(({ body }) => {
        const { head, base } = JSON.parse(body);
        return [head, base];
      });
    expect(opened).toEqual([['fork-15', 'main']]);
    expect(autoMerged(await github.requests())).toBe(true);
    expect([
      holds(checkout, 'fork-15', 15),
      holds(checkout, 'fork-15', 12),
    ]).toEqual([true, false]);
    expect(checkout.branch('train')).toBe(train);
  });

  /** With no train open, the next train is built without the fixer's pull request, which is tested on its own. */
  test('stays off the regular train built beside it', async () => {
    const pulls = [feeder(checkout, 12), fixer(checkout)];
    await startTrain(checkout, {
      ...trainStore(checkout, pulls),
      ...redIssue,
    });
    // A tick starts one action's runs, so the train comes on the tick after the sync sees the fork's pull request.
    await until(() => checkout.branch('fork-15') !== '', WAIT_MS);
    await seedStore(
      checkout.cwd,
      trainStore(checkout, [
        ...pulls,
        { number: 41, head: 'fork-15', sha: checkout.branch('fork-15') },
      ]),
    );
    await until(() => checkout.branch('train') !== '', WAIT_MS);
    expect([
      holds(checkout, 'train', 12),
      holds(checkout, 'train', 15),
    ]).toEqual([true, false]);
    expect(holds(checkout, 'fork-15', 15)).toBe(true);
  });
});

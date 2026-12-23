/**
 * Builds and runs that end neither green nor red: a merge git can't write fails the tick loudly (#1905), and a cancelled
 * run counts as neither passed nor failed (#2232). Read from the sync's copy of GitHub (#3396).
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
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const cancelled = { status: 'completed', conclusion: 'cancelled' };

// The split, fork and culprit branches on origin.
const fixTrains = (origin: string) =>
  git(
    origin,
    'for-each-ref',
    '--format=%(refname:lstrip=2)',
    'refs/heads/split-*',
    'refs/heads/culprit-*',
  );

// `branch` of `pulls`, open as pull request #40, whose run GitHub cancelled, with tf's loop on it.
const cancelledRun = async (pulls: number[], branch: string) => {
  const checkout = await trainCheckout(repo, pulls);
  const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, branch);
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, [
      ...pulls.map(pull => feeder(checkout, pull)),
      { number: 40, head: branch, sha },
    ]),
    'runs/900.json': trainRun(repo, 900, branch, sha, cancelled),
  });
  return { checkout, sha, loop };
};

/**
 * A merge that fails for a reason other than a conflict, here a signer that can't sign, as a loop without the bot's key
 * has, fails loudly with git's reason (#1905). tf used to leave the pull request out, push main's head as train, and open
 * nothing, without a word.
 */
describe('A train git cannot build', () => {
  /** Pushing a train without the pull request would hide the problem. */
  test('A feeder whose merge commit git refuses to write fails the tick with git’s reason and pushes no train', async () => {
    const checkout = await trainCheckout(repo, [12]);
    git(checkout.cwd, 'config', 'commit.gpgsign', 'true');
    git(checkout.cwd, 'config', 'gpg.program', 'false');
    git(checkout.cwd, 'config', 'gpg.format', 'openpgp');
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [feeder(checkout, 12)]),
    });
    const said = () => `${loop.output()}${loop.errors()}`;
    const deadline = Date.now() + 800;
    while (!/gpg failed to sign/.test(said()) && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    expect(said()).toMatch(/gpg failed to sign/);
    expect(checkout.branch('train')).toBe('');
    expect(await loop.pullWrites()).toEqual([]);
  });
});

/** A cancelled "Train tests" run counts as neither passed nor failed, for the train and fix trains alike (#2232). */
describe('A train whose run was cancelled', () => {
  /** Counted as failed, a cancel would split innocent riders. */
  test('It makes no fix trains of a cancelled train of two', async () => {
    const { checkout, loop } = await cancelledRun([12, 15], 'train');
    await trainTicks(loop.output, 2, 600);
    expect(fixTrains(checkout.origin)).toBe('');
  });

  /** Counted as failed, a cancel would hold a lone rider as its culprit. */
  test('It holds no culprit of a cancelled train of one', async () => {
    const { checkout, loop } = await cancelledRun([12], 'train');
    await trainTicks(loop.output, 2, 600);
    expect(fixTrains(checkout.origin)).toBe('');
  });

  /**
   * Counted as passed, a fix train would wait for a landing that never comes, since the required check didn't pass. tf
   * rebuilds it on main, which pushes a new head and starts a new run.
   */
  test('It rebuilds a fix train whose run was cancelled', async () => {
    const { checkout, sha } = await cancelledRun([12, 15], 'split-39-a');
    const deadline = Date.now() + 800;
    while (checkout.branch('split-39-a') === sha && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    expect(checkout.branch('split-39-a')).not.toBe(sha);
    expect(fixTrains(checkout.origin)).toBe('split-39-a');
  });
});

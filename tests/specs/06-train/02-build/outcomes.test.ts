/**
 * Builds and runs that end neither green nor red: a merge git can't write fails the tick loudly (#1905), and a cancelled
 * run counts as neither passed nor failed (#2232). Read from the sync's copy of GitHub (#3396).
 */
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  feeder,
  LOOKED,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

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

// Leaves tf's checkout with a signer that can't sign, as a loop without the bot's key has.
const breakSigner = (cwd: string) => {
  git(cwd, 'config', 'commit.gpgsign', 'true');
  git(cwd, 'config', 'gpg.program', 'false');
  git(cwd, 'config', 'gpg.format', 'openpgp');
};

// Has git sign each commit in tf's checkout with a script that writes the same signature every time.
const useSigner = (cwd: string) => {
  const signer = path.join(cwd, '.git/signer');
  writeFileSync(
    signer,
    `#!/bin/sh\nfor last; do :; done; printf 'bot-signature' > "$last.sig"\n`,
  );
  chmodSync(signer, 0o755);
  writeFileSync(`${signer}.pub`, 'ssh-ed25519 AAAA bot\n');
  git(cwd, 'config', 'commit.gpgsign', 'true');
  git(cwd, 'config', 'gpg.format', 'ssh');
  git(cwd, 'config', 'gpg.ssh.program', signer);
  git(cwd, 'config', 'user.signingkey', `${signer}.pub`);
};

/** GitHub refuses an unsigned commit on a branch whose rules ask for signatures, a train's merge commits too (#3396). */
describe('A checkout that signs its commits', () => {
  /** An unsigned merge would keep the whole train from landing. */
  test('The merge of #12 on its train is signed', async () => {
    const checkout = await trainCheckout(repo, [12]);
    useSigner(checkout.cwd);
    await startTrain(checkout, trainStore(checkout, [feeder(checkout, 12)]));
    const train = await checkout.pushed('train');
    expect(git(checkout.origin, 'cat-file', 'commit', train)).toContain(
      'gpgsig bot-signature',
    );
  });
});

/**
 * A merge that fails for a reason other than a conflict, here a signer that can't sign, as a loop without the bot's key
 * has, fails loudly with git's reason (#1905). tf used to leave the pull request out, push main's head as train, and open
 * nothing, without a word.
 */
describe('A train git cannot build', () => {
  /** Pushing a train without the pull request would hide the problem. */
  test('A feeder whose merge commit git refuses to write fails the tick with git’s reason and pushes no train', async () => {
    const checkout = await trainCheckout(repo, [12]);
    breakSigner(checkout.cwd);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [feeder(checkout, 12)]),
    });
    const said = () => `${loop.output()}${loop.errors()}`;
    await until(() => /gpg failed to sign/.test(said()));
    expect(said()).toMatch(/gpg failed to sign/);
    expect(checkout.branch('train')).toBe('');
    expect(await loop.pullWrites()).toEqual([]);
  });

  /** tf went on leaving every pull request out of a fix train, and tested main alone in its place (#1905, #3396). */
  test('The halves of a failed train git refuses to sign fail with git’s reason, and none is pushed', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    breakSigner(checkout.cwd);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: 40, head: 'train', sha },
      ]),
      'runs/900.json': trainRun(repo, 900, 'train', sha, {
        conclusion: 'failure',
      }),
    });
    const said = () => `${loop.output()}${loop.errors()}`;
    await until(() => /gpg failed to sign/.test(said()));
    expect(said()).toMatch(/gpg failed to sign/);
    expect(fixTrains(checkout.origin)).toBe('');
  });
});

/** A cancelled "Train tests" run counts as neither passed nor failed, for the train and fix trains alike (#2232). */
describe('A train whose run was cancelled', () => {
  /** Counted as failed, a cancel would split innocent riders. */
  test('It makes no fix trains of a cancelled train of two', async () => {
    const { checkout, loop } = await cancelledRun([12, 15], 'train');
    expect(await settledAfter(loop.output, LOOKED)).toBe(true);
    expect(fixTrains(checkout.origin)).toBe('');
  });

  /** Counted as failed, a cancel would hold a lone rider as its culprit. */
  test('It holds no culprit of a cancelled train of one', async () => {
    const { checkout, loop } = await cancelledRun([12], 'train');
    expect(await settledAfter(loop.output, LOOKED)).toBe(true);
    expect(fixTrains(checkout.origin)).toBe('');
  });

  /**
   * Counted as passed, a fix train would wait for a landing that never comes, since the required check didn't pass. tf
   * rebuilds it on main, which pushes a new head and starts a new run.
   */
  test('It rebuilds a fix train whose run was cancelled', async () => {
    const { checkout, sha } = await cancelledRun([12, 15], 'split-39-a');
    await until(() => checkout.branch('split-39-a') !== sha);
    expect(checkout.branch('split-39-a')).not.toBe(sha);
    expect(fixTrains(checkout.origin)).toBe('split-39-a');
  });
});

/**
 * Every worktree of a repository shares one copy of origin's branches. An agent that fetches or pushes from its own
 * worktree can hold one of them for a moment, just as tf fetches for the train (#2239, #3396).
 */
import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { looked } from '../../../utils/push.ts';
import {
  feeder,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

// Another git process holds `branch` during the checkout's first two fetches, and has let go by its third. The pull
// request's look and the train's each fetch, in either order, so one of the two is the train's. The pull request's look
// says nothing of a failed fetch. git itself waits 100 ms for a held branch, which here would only cost the test time.
const heldForTwoFetches = async (cwd: string, branch: string) => {
  const lock = path.join(cwd, '.git/refs/remotes/origin', `${branch}.lock`);
  const seen = path.join(cwd, '.git/fetches');
  const script = path.join(cwd, '.git/upload-pack.sh');
  await writeFile(
    script,
    `#!/bin/sh
echo fetch >> '${seen}'
if [ "$(wc -l < '${seen}')" -gt 2 ]; then rm -f '${lock}'; else touch '${lock}'; fi
exec git-upload-pack "$@"
`,
  );
  await chmod(script, 0o755);
  git(cwd, 'config', 'remote.origin.uploadpack', script);
  git(cwd, 'config', 'core.filesRefLockTimeout', '0');
};

const held = given(async () => {
  const checkout = await trainCheckout(repo, [12]);
  const { cwd, origin, main } = checkout;
  git(origin, 'update-ref', 'refs/heads/train-3', main);
  await heldForTwoFetches(cwd, 'train-3');
  return checkout;
});

/**
 * tf gave up on a train or a pull request when its fetch met another git process on one branch, showed the failure in
 * the pane, and often looked again only a minute later (#2239). Now it fetches again, builds the train and shows no error.
 */
test('The train is built, with no error shown, though another git process holds a branch as tf fetches', async () => {
  const checkout = held();
  const { output } = await startTrain(
    checkout,
    trainStore(checkout, [feeder(checkout, 12)]),
  );
  expect(await checkout.pushed('train')).not.toBe('');
  expect(await until(() => output().includes(looked(12)))).toBe(true);
  expect(output()).not.toContain('cannot lock ref');
});

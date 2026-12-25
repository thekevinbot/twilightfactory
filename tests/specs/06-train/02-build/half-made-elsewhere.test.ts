/**
 * Claude Code makes an agent's worktree itself, outside tf's loop. Until git is done with it, a git command of tf's that
 * lists the repository's worktrees fails on the half-made one (#3396).
 */
import { expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { slowGit } from '../../../utils/slow-git.ts';
import {
  feeder,
  LOOKED,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import { newWorktree } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';

warmTrain(repo, { env: { PATH: slowGit('list beside another') } });

// tf asks git for the worktrees only once there is one.
const made = given(async () => {
  const checkout = await trainCheckout(repo, [18]);
  newWorktree(checkout, 'issue-18');
  return checkout;
});

/** The pane showed git's error, and tf saw no agents at work until its next look (#3396). */
test('No git error shows when tf looks while another process is making a worktree', async () => {
  const checkout = made();
  const { output } = await startTrain(
    checkout,
    trainStore(checkout, [feeder(checkout, 18)]),
  );
  expect(await until(() => LOOKED.test(output()))).toBe(true);
  expect(output()).not.toContain('commondir');
});

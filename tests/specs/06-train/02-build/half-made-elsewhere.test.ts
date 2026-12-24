/**
 * Claude Code makes an agent's worktree itself, outside tf's loop. Until git is done with it, a git command of tf's that
 * lists the repository's worktrees fails on the half-made one (#3396).
 */
import { expect, test } from 'vitest';
import { slowGit } from '../../../utils/slow-git.ts';
import {
  feeder,
  LOOKED,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter } from '../../../utils/until.ts';

const repo = 'acme/widgets';

warmTrain(repo, { env: { PATH: slowGit('list beside another') } });

/** The pane showed git's error, and tf saw no agents at work until its next look (#3396). */
test('No git error shows when tf looks while another process is making a worktree', async () => {
  const checkout = await trainCheckout(repo, [18]);
  const { output } = await startTrain(
    checkout,
    trainStore(checkout, [feeder(checkout, 18)]),
  );
  expect(await settledAfter(output, LOOKED)).toBe(true);
  expect(output()).not.toContain('commondir');
});

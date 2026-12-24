/**
 * A pull request lands on GitHub before tf pulls main, and the checkout's main may be unable to pull at all. tf cleans
 * up after the landed work either way, as every commit of it is on GitHub (#3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import {
  closedPull,
  left,
  mergedWorktree,
  notices,
  trackMain,
} from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';

/** The checkout's main has a commit of its own, so tf can't pull the main that #44 landed on. */
describe('A worktree that landed on a main tf has not pulled', () => {
  warmTrain(repo, { env: { TF_HUNG_MS: '1' } });
  let checkout: Awaited<ReturnType<typeof trainCheckout>>;
  beforeEach(async () => {
    checkout = await trainCheckout(repo, []);
    trackMain(checkout);
    mergedWorktree(checkout, 'merged');
    git(checkout.cwd, 'commit', '-q', '--allow-empty', '-m', 'not pushed');
  }, 60_000);

  /**
   * Git deletes a merged branch only once the checkout's own main has it. tf removed the worktree and left the branch,
   * which nothing looked at again (#3396).
   */
  test('tf removes it and its branch without waiting for a pull', async () => {
    const { output } = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...closedPull(checkout, 44, 'merged'),
    });
    const swept = () => notices(output(), / \.worktrees\/merged/);
    await until(() => swept().length > 0, 800);
    expect(swept()).toEqual([
      'notice: #44 merged: removed .worktrees/merged and branch merged',
    ]);
    expect(left(checkout.cwd)).toMatchObject({ folders: [], branches: [] });
  });
});

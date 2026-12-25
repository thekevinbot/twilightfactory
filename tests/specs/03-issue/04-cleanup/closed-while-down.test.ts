/**
 * An issue closes while tf isn't running, with its agent's worktree still there. When tf starts, its store already
 * holds the closed issue, so no change tells tf about it. It cleans up all the same (#1497, #3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedIssue } from '../../../utils/store.ts';
import { startTrain, trainStore } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { agentState, left, pushedWorktree } from '../../../utils/worktrees.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';

/** Issue #12 closed while tf was down, with its finished agent's worktree left behind. */
describe('An issue closed while tf was down', () => {
  let cwd = '';
  beforeEach(async () => {
    const checkout = await trainCheckout(repo, []);
    ({ cwd } = checkout);
    const { dir } = pushedWorktree(checkout, 'issue-12');
    agentState(dir, 'agent/agent.json', { state: 'complete', tries: 1 });
    await startTrain(checkout, {
      ...trainStore(checkout, []),
      'issues/12.json': storedIssue(repo, 12, { state: 'closed' }),
    });
    await until(() => !left(cwd).exists('issue-12'), 10_000);
  }, 60_000);

  /** Its worktree and branch go, so `.worktrees/` holds only work in progress. */
  test('tf removes its worktree and branch when it starts', () => {
    expect(left(cwd)).toMatchObject({ folders: [], branches: [] });
  });
});

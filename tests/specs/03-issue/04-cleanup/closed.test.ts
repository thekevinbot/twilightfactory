/**
 * A closed issue's agent delivers nothing (#1497): its commits are never pushed and no pull request opens. tf stops an
 * agent still working on it and removes the worktree and branch, so `.worktrees/` doesn't fill with finished work. tf
 * learns the issue closed from the sync's store (#3396).
 */
import { describe, expect, test } from 'vitest';
import { commit } from '../../../utils/delivery.ts';
import { given } from '../../../utils/given.ts';
import { storedIssue } from '../../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import { agentState, left, newWorktree } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';
warmTrain(repo);

// Issue #12 closed while its agent, in `agent`, had one commit in .worktrees/issue-12. tf hears of it once the test
// calls what this returns.
const closedWith = (agent: object) => {
  const made = given(async () => {
    const checkout = await trainCheckout(repo, []);
    const dir = newWorktree(checkout, 'issue-12');
    commit(dir, 'fix.txt', 'fix\n', 'Fix the thing');
    agentState(dir, 'agent/agent.json', agent);
    return checkout;
  });
  return async () => {
    const checkout = made();
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'issues/12.json': storedIssue(repo, 12, { state: 'closed' }),
    });
    const removed = () => until(() => !left(checkout.cwd).exists('issue-12'));
    return { checkout, loop, removed };
  };
};

/** Issue #12 closed after its agent finished and before tf delivered its commit. */
describe('A closed issue whose agent finished', () => {
  const started = closedWith({ state: 'complete', tries: 1 });

  /** The commit stays off the origin, no pull request opens, and the worktree and branch go. */
  test("It leaves the agent's commit undelivered and removes its worktree", async () => {
    const { checkout, loop, removed } = await started();
    expect(await removed()).toBe(true);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).toEqual([]);
  });
});

/** Issue #12 closed with its agent in the middle of its work. */
describe('A closed issue whose agent still works', () => {
  const started = closedWith({ state: 'working', tries: 1, pid: process.pid });

  /** tf asks the mod to stop the agent, delivers nothing and removes the worktree; nothing starts it again. */
  test('It stops the agent, delivers nothing, and removes its worktree', async () => {
    const { checkout, loop, removed } = await started();
    expect(await removed()).toBe(true);
    expect(loop.output()).toMatch(/^agent: stop \{"name":"issue #12"\}$/m);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).toEqual([]);
    expect(loop.starts().filter(({ number }) => number === 12)).toEqual([]);
  });
});

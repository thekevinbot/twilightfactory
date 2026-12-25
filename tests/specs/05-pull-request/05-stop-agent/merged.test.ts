/**
 * An agent whose pull request merged has its later commits go to a new pull request into main, since the merged branch
 * takes no more work (#1883, #1894). tf learns of the merge from the sync's copy of GitHub, never a read of its own
 * (#3388, #3396).
 */
import { describe, expect, test } from 'vitest';
import { commit } from '../../../utils/delivery.ts';
import { given } from '../../../utils/given.ts';
import {
  openPull,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import { agentState, newWorktree } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';
warmTrain(repo);

// Pull request #40 from issue-12 merged at its pushed head, or closed with `state`; its agent, in `agent`, made one
// more commit after. tf hears of it once the test calls what this returns.
const closedWith = (agent: object, state = 'merged') => {
  const made = given(async () => {
    const checkout = await trainCheckout(repo, []);
    const dir = newWorktree(checkout, 'issue-12');
    const merged = commit(dir, 'fix.txt', 'fix\n', 'Fix the thing');
    git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
    const head = commit(dir, 'after.txt', 'after\n', 'Edit after the merge');
    agentState(dir, 'pr/agent.json', agent);
    return { checkout, merged, head };
  });
  return async () => {
    const { checkout, merged, head } = made();
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'pull-requests/40.json': openPull(repo, 40, 'issue-12', merged, {
        state,
        mergedAt: state === 'merged' ? '2026-12-01T00:00:00Z' : null,
        fixes: [12],
      }),
    });
    return { checkout, merged, head, loop };
  };
};

const pulls = `POST https://api.github.com/repos/${repo}/pulls`;

// The pull requests tf opened, by their bodies.
const opened = async (loop: Awaited<ReturnType<typeof startTrain>>) =>
  (await loop.github.requests())
    .filter(({ method, absoluteUrl }) => `${method} ${absoluteUrl}` === pulls)
    .map(({ body }) => JSON.parse(String(body)) as Record<string, unknown>);

const working = { state: 'working', tries: 1, pid: process.pid };

/** Pull request #40 from issue-12 merged at its pushed head; its agent made one more commit and finished. */
describe('An agent whose pull request merged', () => {
  const started = closedWith({ state: 'complete', tries: 1 });

  /** Its commit goes to a new pull request named after the merged one, and the merged branch is left alone. */
  test('It opens a follow-up pull request into main from the store’s merge alone', async () => {
    const { checkout, merged, head, loop } = await started();
    await until(async () => (await loop.pullWrites()).includes(pulls));
    const [pull] = await opened(loop);
    expect(pull).toMatchObject({ base: 'main', title: 'Follow up #40' });
    expect(String(pull?.body)).toContain('Edit after the merge');
    expect(String(pull?.body)).toContain('Refs #12');
    expect(checkout.branch(String(pull?.head))).toBe(head);
    expect(checkout.branch('issue-12')).toBe(merged);
    const reads = (await loop.github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'GET' && absoluteUrl.includes('/pulls'),
    );
    expect(reads).toEqual([]);
  });
});

/** Pull request #40 merged while its agent was at work, one commit past what merged. */
describe('An agent still working on a merged pull request', () => {
  const started = closedWith(working);

  /**
   * The agent does no more work on a merged branch (#1836). Its commits are kept and go to a new pull request into main
   * (#1886). The merge comes from the store alone, so a merge made while tf was down counts too (#1859, #3388).
   */
  test('It is stopped, and its commits go to a new pull request', async () => {
    const { checkout, merged, head, loop } = await started();
    await until(async () => (await opened(loop)).length > 0);
    expect(loop.output()).toMatch(/^agent: stop \{"name":"pr #40"\}$/m);
    expect(git(checkout.cwd, 'rev-parse', 'refs/tf/undelivered/issue-12')).toBe(
      head,
    );
    expect(await opened(loop)).toMatchObject([
      { base: 'main', title: 'Follow up #40' },
    ]);
    expect(checkout.branch('issue-12')).toBe(merged);
  });
});

/**
 * Closing a pull request stops the agent working on it, since a closed pull request has no more work (#1836, #2377). tf
 * learns of the close from the sync's copy of GitHub, not from a read of its own (#3388).
 */
describe('An agent whose pull request closed', () => {
  const started = closedWith(working, 'closed');

  /** Pull request #40 closed unmerged while its agent works; tf asks its mod to stop that agent. */
  test('It stops the agent working on a closed pull request', async () => {
    const { loop } = await started();
    const stopped = /^agent: stop \{"name":"pr #40"\}$/m;
    await until(() => stopped.test(loop.output()));
    expect(loop.output()).toMatch(stopped);
  });
});

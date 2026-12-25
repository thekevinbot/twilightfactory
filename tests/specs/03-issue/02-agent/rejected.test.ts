/**
 * Kevin closing an issue's pull request unmerged rejects its commits: tf never pushes them into another pull request
 * (#1103). With the issue still open, the agent gets a fresh try from main (#1115), and commits it made after the
 * rejected ones are kept (#1518). tf learns of the close from the sync's copy of GitHub (#2370, #3396).
 */
import { describe, expect, test } from 'vitest';
import { commit } from '../../../utils/delivery.ts';
import { given } from '../../../utils/given.ts';
import { storedIssue } from '../../../utils/store.ts';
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

const WRONG = 'Fix the thing the wrong way';
const RIGHT = 'Fix the thing the right way';

// Claimed issue #12, whose agent's commit was pushed as pull request #40 and closed unmerged. With
// `twice`, the agent tried again on top and #41 closed the same way. `after` runs in the worktree; the agent's state
// file says it finished after `tries`. tf hears of it all once the test calls what this returns.
const rejected = (
  after: (dir: string) => void,
  { tries = 1, twice = false } = {},
) => {
  const made = given(async () => {
    const checkout = await trainCheckout(repo, []);
    const dir = newWorktree(checkout, 'issue-12');
    const head = commit(dir, 'fix.txt', 'wrong\n', WRONG);
    git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
    const second = twice && commit(dir, 'again.txt', 'wrong\n', 'Again');
    after(dir);
    agentState(dir, 'agent/agent.json', { state: 'complete', tries });
    return { checkout, dir, head, second };
  });
  return async () => {
    const { checkout, dir, head, second } = made();
    const closed = { state: 'closed', fixes: [12] };
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'issues/12.json': storedIssue(repo, 12, { labels: ['claim'] }),
      'pull-requests/40.json': openPull(repo, 40, 'issue-12', head, closed),
      ...(second && {
        'pull-requests/41.json': openPull(repo, 41, 'issue-12', second, closed),
      }),
    });
    await until(() => loop.starts().length > 0);
    const subjects = git(dir, 'log', '--format=%s', 'origin/main..HEAD')
      .split('\n')
      .filter(Boolean);
    return { checkout, dir, loop, subjects };
  };
};

const pulls = `POST https://api.github.com/repos/${repo}/pulls`;

/** Pull request #40 from issue-12 closed unmerged while issue #12 stays open. */
describe('An issue whose pull request closed unmerged', () => {
  const started = rejected(() => undefined);

  /** Rejected commits don't count as delivered, so tf resets the branch to main, deletes it on origin and starts again. */
  test('Its branch is reset to main, deleted on origin, and its agent starts again with no pull request opened', async () => {
    const { checkout, dir, loop, subjects } = await started();
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
    expect(subjects).toEqual([]);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(checkout.main);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).not.toContain(pulls);
  });
});

/** Its branch was deleted with the pull request, and its agent committed again before it ended. */
describe('Commits made after the rejected ones', () => {
  const started = rejected(
    dir => {
      git(dir, 'push', '-q', 'origin', '--delete', 'issue-12');
      git(dir, 'fetch', '-q', '--prune', 'origin');
      commit(dir, 'other.txt', 'right\n', RIGHT);
    },
    { tries: 3 },
  );

  /** Resetting a rejected branch used to drop every commit on it, including new work never pushed. Only the rejected commits leave (#1518). */
  test('survive the reset and the next start', async () => {
    const { checkout, loop, subjects } = await started();
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
    expect(subjects).toEqual([RIGHT]);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).not.toContain(pulls);
  });
});

/** A second try rejected too leaves two pull requests closed on one branch. */
describe('An issue with two rejected pull requests', () => {
  const started = rejected(
    dir => {
      commit(dir, 'other.txt', 'right\n', RIGHT);
    },
    { twice: true },
  );

  /** Both tries leave the branch, and only what came after the later one stays (#1518). */
  test('keeps only the commits after the later one', async () => {
    const { subjects } = await started();
    expect(subjects).toEqual([RIGHT]);
  });
});

/** A later commit that builds on the rejected one can't move to main without it. */
describe('A commit that needs the rejected one', () => {
  const started = rejected(dir => {
    commit(dir, 'fix.txt', 'mended\n', 'Mend the wrong fix');
  });

  /** The agent starts from main, and the commit stays in the repository for Kevin to find (#1518). */
  test('is kept aside, and the branch is reset to main', async () => {
    const { checkout, dir, loop, subjects } = await started();
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
    expect(subjects).toEqual([]);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(checkout.main);
    const aside = 'refs/tf/undelivered/issue-12';
    expect(git(dir, 'log', '-1', '--format=%s', aside)).toBe(
      'Mend the wrong fix',
    );
  });
});

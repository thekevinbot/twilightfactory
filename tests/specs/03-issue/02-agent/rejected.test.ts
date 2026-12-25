/**
 * Kevin closing an issue's pull request unmerged rejects its commits: tf never pushes them into another pull request
 * (#1103). With the issue still open, the agent gets a fresh try from main (#1115), and commits it made after the
 * rejected ones are kept (#1518). tf learns of the close from the sync's copy of GitHub (#2370, #3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  openPull,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const commit = (dir: string, file: string, subject: string) => {
  writeFileSync(path.join(dir, file), `${subject}\n`);
  git(dir, 'add', file);
  git(dir, 'commit', '-q', '-m', subject);
  return git(dir, 'rev-parse', 'HEAD');
};

// Claimed issue #12, whose agent's commit was pushed as pull request #40 and closed unmerged. With
// `twice`, the agent tried again on top and #41 closed the same way. `after` runs in the worktree before tf starts; the
// agent's state file says it finished after `tries`.
const rejected = async (
  after: (dir: string) => void,
  { tries = 1, twice = false } = {},
) => {
  const checkout = await trainCheckout(repo, []);
  const dir = path.join(checkout.cwd, '.worktrees', 'issue-12');
  git(
    checkout.cwd,
    'worktree',
    'add',
    '-q',
    dir,
    '-b',
    'issue-12',
    'origin/main',
  );
  const head = commit(dir, 'fix.txt', 'Fix the thing the wrong way');
  git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
  const second = twice && commit(dir, 'again.txt', 'Fix it wrong again');
  after(dir);
  mkdirSync(path.join(dir, '.state', 'agent'), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  writeFileSync(
    path.join(dir, '.state', 'agent', 'agent.json'),
    JSON.stringify({ state: 'complete', tries }),
  );
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'issues/12.json': {
      number: 12,
      title: 'Fix the thing',
      body: '',
      state: 'open',
      labels: ['claim'],
      author: 'thekevinscott',
      url: `https://github.com/${repo}/issues/12`,
      createdAt: '2026-12-14T00:00:00Z',
    },
    'pull-requests/40.json': openPull(repo, 40, 'issue-12', head, {
      state: 'closed',
      fixes: [12],
    }),
    ...(second && {
      'pull-requests/41.json': openPull(repo, 41, 'issue-12', second, {
        state: 'closed',
        fixes: [12],
      }),
    }),
  });
  await until(() => loop.starts().length > 0);
  const subjects = git(dir, 'log', '--format=%s', 'origin/main..HEAD')
    .split('\n')
    .filter(Boolean);
  return { checkout, dir, loop, subjects };
};

const pulls = `POST https://api.github.com/repos/${repo}/pulls`;

/** Pull request #40 from issue-12 closed unmerged while issue #12 stays open. */
describe('An issue whose pull request closed unmerged', () => {
  /** Rejected commits don't count as delivered, so tf resets the branch to main, deletes it on origin and starts again. */
  test('Its branch is reset to main, deleted on origin, and its agent starts again with no pull request opened', async () => {
    const { checkout, dir, loop, subjects } = await rejected(() => undefined);
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
    expect(subjects).toEqual([]);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(checkout.main);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).not.toContain(pulls);
  });

  /** Resetting a rejected branch used to drop every commit on it, including new work never pushed. Only the rejected commits leave (#1518). */
  test("Its agent's undelivered commits survive the reset and the next start", async () => {
    const { checkout, loop, subjects } = await rejected(
      dir => {
        git(dir, 'push', '-q', 'origin', '--delete', 'issue-12');
        git(dir, 'fetch', '-q', '--prune', 'origin');
        commit(dir, 'other.txt', 'Fix the thing the right way');
      },
      { tries: 3 },
    );
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
    expect(subjects).toEqual(['Fix the thing the right way']);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).not.toContain(pulls);
  });

  /** A second try rejected too leaves two pull requests closed on one branch. Both tries leave it, and only what came after the later one stays (#1518). */
  test('With two rejected, only the commits after the later one survive', async () => {
    const { subjects } = await rejected(
      dir => {
        commit(dir, 'other.txt', 'Fix the thing the right way');
      },
      { twice: true },
    );
    expect(subjects).toEqual(['Fix the thing the right way']);
  });

  /** A later commit that builds on the rejected one can't move to main without it. The agent starts from main, and the commit stays in the repository for Kevin to find (#1518). */
  test('A commit that needs the rejected one is kept aside, and the branch is reset to main', async () => {
    const { checkout, dir, loop, subjects } = await rejected(tree => {
      commit(tree, 'fix.txt', 'Mend the wrong fix');
    });
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
    expect(subjects).toEqual([]);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(checkout.main);
    const aside = 'refs/tf/undelivered/issue-12';
    expect(git(dir, 'log', '-1', '--format=%s', aside)).toBe(
      'Mend the wrong fix',
    );
  });
});

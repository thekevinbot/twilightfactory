/**
 * An agent whose pull request merged has its later commits go to a new pull request into main, since the merged branch
 * takes no more work (#1883, #1894). tf learns of the merge from the sync's copy of GitHub, never a read of its own
 * (#3388, #3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { openPull, startTrain, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

const waitFor = async (done: () => Promise<boolean>, ms: number) => {
  const deadline = Date.now() + ms;
  while (!(await done()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

/** Pull request #40 from issue-12 merged at its pushed head; its agent finished with one more commit. */
describe('An agent that finished after its pull request merged', () => {
  /** Its commit goes to a new pull request named after the merged one, and the merged branch is left alone. */
  test('It opens a follow-up pull request into main from the store’s merge alone', async () => {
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
    writeFileSync(path.join(dir, 'fix.txt'), 'fix\n');
    git(dir, 'add', 'fix.txt');
    git(dir, 'commit', '-q', '-m', 'Fix the thing');
    const merged = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
    writeFileSync(path.join(dir, 'after.txt'), 'after\n');
    git(dir, 'add', 'after.txt');
    git(dir, 'commit', '-q', '-m', 'Edit after the merge');
    mkdirSync(path.join(dir, '.state', 'pr'), { recursive: true });
    writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
    writeFileSync(
      path.join(dir, '.state', 'pr', 'agent.json'),
      JSON.stringify({ state: 'complete', tries: 1 }),
    );
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'pull-requests/40.json': openPull(repo, 40, 'issue-12', merged, {
        state: 'merged',
        mergedAt: '2026-12-01T00:00:00Z',
        fixes: [12],
      }),
    });
    await waitFor(
      async () =>
        (await loop.pullWrites()).includes(
          `POST https://api.github.com/repos/${repo}/pulls`,
        ),
      800,
    );
    expect(await loop.pullWrites()).toContain(
      `POST https://api.github.com/repos/${repo}/pulls`,
    );
    expect(checkout.branch('issue-12')).toBe(merged);
    const reads = (await loop.github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'GET' && absoluteUrl.includes('/pulls'),
    );
    expect(reads).toEqual([]);
  });
});

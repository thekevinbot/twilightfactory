/**
 * Fix trains after their run: a fix train of one whose run failed holds its culprit until the culprit's agent answers,
 * and one whose members all left is deleted so they can ride again (#2051, #2231, #1992). Read from the sync's copy of
 * GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  openPull,
  startTrain,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import {
  git,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
const failed = { status: 'completed', conclusion: 'failure' };

// Whether origin's `branch` holds `sha`.
const holds = (origin: string, branch: string, sha: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
};

// tf's answer on a pull request, as its agent posts one when it pushed nothing.
const answer = {
  id: 700,
  kind: 'comment',
  author: 'thekevinbot',
  body: 'Only flaky specs failed.\n\n<!-- tf:agent-comment -->',
  url: `https://github.com/${repo}/pull/12#issuecomment-700`,
  createdAt: '2026-12-14T00:20:00Z',
};

/** A fix train after its run (#2231). */
describe('A fix train after its run', () => {
  /**
   * split-40-b, a half of failed train #40 with #12 alone, failed, and main moved on. Once #12's agent answered the run
   * with a comment and no push, as when only flaky specs failed, it is freed: rebuilt on the newer main (#1992).
   */
  test('It rebuilds a failed fix train of one on the newer main once its agent answered the run', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const sha = pushTrain(
      checkout.cwd,
      checkout.main,
      checkout.heads,
      'split-40-b',
    );
    const main = await pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'later.txt',
    );
    const now = { ...checkout, main };
    await startTrain(now, {
      ...trainStore(now, [{ number: 41, head: 'split-40-b', sha }]),
      'pull-requests/12.json': openPull(
        repo,
        12,
        'issue-12',
        feeder(now, 12).sha,
        {
          comments: [answer],
        },
      ),
      'runs/9.json': trainRun(repo, 9, 'split-40-b', sha, failed),
    });
    const rebuilt = async () => {
      const deadline = Date.now() + 800;
      while (Date.now() < deadline) {
        for (const branch of ['split-40-b', 'train']) {
          if (holds(checkout.origin, branch, main)) {
            return branch;
          }
        }
        await new Promise(resolve => {
          setTimeout(resolve, 25);
        });
      }
      return '';
    };
    const branch = await rebuilt();
    expect(branch).not.toBe('');
    expect(holds(checkout.origin, branch, checkout.heads.get(12) ?? '')).toBe(
      true,
    );
  });
});

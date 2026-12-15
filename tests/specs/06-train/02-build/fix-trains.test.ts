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
  trainTicks,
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

const passed = { status: 'completed', conclusion: 'success' };

// Fix train split-40-a of #12 and #15 passed, then main moved with a change #12 conflicts with, though GitHub still
// calls #12 clean. `pushed` is #12's head after its agent pushed, if it has.
const droppedSuspect = async (rebuilt: boolean) => {
  const checkout = await trainCheckout(repo, [12, 15]);
  const { cwd, heads } = checkout;
  const sha = pushTrain(cwd, checkout.main, heads, 'split-40-a');
  const main = await pushCommit(
    cwd,
    checkout.main,
    'refs/heads/main',
    'pr-12.txt',
  );
  const now = { ...checkout, main };
  const half = rebuilt
    ? pushTrain(cwd, main, new Map([[15, heads.get(15) ?? '']]), 'split-40-a')
    : sha;
  const twelve = rebuilt
    ? await pushCommit(cwd, main, 'refs/heads/issue-12', 'pr-12-fixed.txt')
    : (heads.get(12) ?? '');
  const loop = await startTrain(now, {
    ...trainStore(now, [
      { ...feeder(now, 12), sha: twelve },
      feeder(now, 15),
      {
        number: 41,
        head: 'split-40-a',
        sha: half,
        ...(rebuilt ? {} : { mergeable: 'CONFLICTING' }),
      },
    ]),
    'runs/9.json': trainRun(repo, 9, 'split-40-a', sha, passed),
  });
  return { checkout: now, loop, twelve };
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

  /**
   * A fix train whose members all left, as when its culprit's agent pushed a fix, is deleted (#2051). That is what lets
   * the pushed pull request ride again: while its old commits sit in an open fix train, it is kept off every train.
   */
  test("It deletes a fix train whose culprit pushed a fix, and puts the culprit's new head on the regular train", async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads, origin } = checkout;
    const sha = pushTrain(
      cwd,
      main,
      new Map([[12, heads.get(12) ?? '']]),
      'split-40-a',
    );
    const fixed = await pushCommit(
      cwd,
      heads.get(12) ?? '',
      'refs/heads/issue-12',
      'pull-12-fix.txt',
    );
    await startTrain(checkout, {
      ...trainStore(checkout, [
        { ...feeder(checkout, 12), sha: fixed },
        feeder(checkout, 15),
        { number: 41, head: 'split-40-a', sha },
      ]),
    });
    expect(await checkout.pushed('train', 800)).not.toBe('');
    expect(holds(origin, 'train', fixed)).toBe(true);
    expect(checkout.branch('split-40-a')).toBe('');
  });

  /**
   * A fix train behind a main its member #12 conflicts with is rebuilt without #12, as merges only, so no bookkeeping
   * commit lands on main with it (#2234, #2270, #2727). #12 has no verdict yet, so it stays off the regular train until
   * its agent pushes. Seen 2026-12-09: two such suspects rode the next train and failed it twice.
   */
  test('It rebuilds a fix train without a suspect that conflicts with the new main, and keeps the suspect off the regular train', async () => {
    const { checkout, loop } = await droppedSuspect(false);
    const { origin, heads, main } = checkout;
    const deadline = Date.now() + 600;
    while (!holds(origin, 'split-40-a', main) && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    expect(holds(origin, 'split-40-a', heads.get(15) ?? '')).toBe(true);
    expect(holds(origin, 'split-40-a', heads.get(12) ?? '')).toBe(false);
    expect(
      git(
        origin,
        'log',
        '--format=%s',
        '--first-parent',
        'refs/heads/split-40-a',
        '--not',
        'refs/heads/main',
      ).split('\n'),
    ).toEqual(['Fix train: pull request #15 from issue-15']);
    const ticks = await trainTicks(loop.output, 0, 0);
    await trainTicks(loop.output, ticks + 1, 300);
    expect(holds(origin, 'train', heads.get(12) ?? '')).toBe(false);
  });

  /** Once the dropped suspect's agent pushed a head that merges, it rides the regular train (#2234). */
  test('It puts a dropped suspect on the regular train once its agent pushed', async () => {
    const { checkout, twelve } = await droppedSuspect(true);
    expect(await checkout.pushed('train', 800)).not.toBe('');
    expect(holds(checkout.origin, 'train', twelve)).toBe(true);
  });
});

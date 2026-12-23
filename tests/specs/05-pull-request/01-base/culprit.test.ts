/**
 * Under merge = "train", a failed train with one pull request sends that pull request back to its agent with the
 * failure (#1856). These specs check when it must not: the agent already answered, or the run tested more than one pull
 * request. Each runs `tf run` on a local origin with a seeded store and reads the agents it starts (#2370, #3396).
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  openPull,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import {
  git,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
// Ended just now, after the checkout's commits, so it is newer than any push tf saw.
const failed = () => ({
  status: 'completed',
  conclusion: 'failure',
  updatedAt: new Date().toISOString(),
});

const startsOf = (
  loop: { starts: () => { kind: string; number: number }[] },
  number: number,
) =>
  loop.starts().filter(start => start.kind === 'pr' && start.number === number)
    .length;

/** A culprit's agent starts once per failed run, and only for a run that tested its pull request alone. */
describe("A culprit's agent", () => {
  /**
   * A culprit stays named until its agent pushes or main moves (#1992). Once its agent answered the failed run with a
   * comment, the pull request must not start it again, or it would post the same comment on every tick (#2048).
   */
  test("It doesn't start again once the culprit's agent commented after the failed run", async () => {
    const checkout = await trainCheckout(repo, [12]);
    git(
      checkout.cwd,
      'push',
      '-q',
      'origin',
      `${checkout.heads.get(12)}:refs/heads/issue-12`,
    );
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [{ number: 40, head: 'train', sha }]),
      'pull-requests/12.json': openPull(
        repo,
        12,
        'issue-12',
        feeder(checkout, 12).sha,
        {
          comments: [
            {
              id: 700,
              kind: 'comment',
              author: 'thekevinbot',
              body: 'Only flaky specs failed.\n\n<!-- tf:agent-comment -->',
              url: `https://github.com/${repo}/pull/12#issuecomment-700`,
              createdAt: new Date(Date.now() + 60_000).toISOString(),
            },
          ],
        },
      ),
      'runs/9.json': trainRun(repo, 9, 'train', sha, failed()),
    });
    expect(await trainTicks(loop.output, 2, 800)).toBeGreaterThanOrEqual(2);
    expect(startsOf(loop, 12)).toBe(0);
  });

  /**
   * A failed train that carried more than one pull request names no culprit, even once all but one have pushed since its
   * run (#3279). Seen 2026-12-11: train 2 failed with #3035 and #3058 aboard; #3058 pushed, and #3035's agent got the
   * run's failures, which came from #3058. The one left aboard is tested alone before its agent gets any failures.
   */
  test("It doesn't start for the one pull request left of a failed two-member train once the other pushed", async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    git(cwd, 'push', '-q', 'origin', `${heads.get(12)}:refs/heads/issue-12`);
    const train = pushTrain(cwd, main, heads);
    const moved = await pushCommit(
      cwd,
      heads.get(15) ?? '',
      'refs/pull/15/head',
      'fix-15.txt',
    );
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { ...feeder(checkout, 15), sha: moved },
        { number: 40, head: 'train', sha: train },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', train, failed()),
    });
    expect(await checkout.pushed('split-40-a', 800)).toBeTruthy();
    expect(startsOf(loop, 12)).toBe(0);
  });
});

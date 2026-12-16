import { expect } from 'vitest';
import { test } from 'vitest';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { commit } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { contains } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { git as git_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pushPull } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { describe } from 'vitest';

/**
 * Under merge = "train", a failed train with more than one pull request splits into fix trains, and a failed train with
 * one sends that pull request back to its agent with the failure (#1856). Before, both waited forever. Driven through
 * `tf run` against a local origin and fixture GitHub, with the spec answering agent starts as the mod would (#2370).
 * The file's tests share one loop, reset between them (#3669).
 */
describe('merging/train/failed-train', () => {
  const { repos, runLoop } = sharedLoop();

  // GitHub after the train's tests failed: the feeders without auto-merge, the train's pull request #40 with it.
  const failedTrain = async (pulls: number[], run = 900) => {
    const { origin, author, checkout, heads } = await repos(pulls);
    const train = buildBranch(author, 'train', pulls, heads);
    const fixture = github([
      ...pulls.map(number => feeder(number, heads[number] ?? '')),
      { number: 40, ref: 'train', sha: train, autoMerge: true },
    ]);
    fixture.runs(train, trainRun(run, train, 'failure'));
    return { origin, author, checkout, fixture, train };
  };

  /**
   * A culprit stays named until its agent pushes or main moves (#1992). Once its agent answered the failed run with a
   * comment, the pull request must not start it again, or it would post the same comment on every tick (#2048).
   */
  test("Under merge = train, a culprit whose agent commented after the failed run doesn't start its agent again", async () => {
    const { fixture } = await failedTrain([12]);
    fixture.tfComment(12, '2026-12-02T01:00:00Z');
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(6);
    expect(loop.starts(12)).toBe(0);
  }, 90_000);
});

/**
 * A failed train that carried more than one pull request names no culprit, even once all but one of them have pushed
 * since its run (#3279). The run tested them together, so it says nothing about the one left alone. Driven through
 * `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/fix-train-moved-member', () => {
  // `train-2`, pull request #40, built from main with #12 and #15; its run 900 failed. Then #15's agent pushed a new head.
  const movedAfterFailure = async () => {
    const setup = await repos_3([12, 15]);
    const failed = buildBranch(setup.author, 'train-2', [12, 15], setup.heads);
    git_3(setup.author, 'checkout', '-q', 'issue-15');
    const pushed = commit(setup.author, 'fix-15.txt');
    git_3(setup.author, 'checkout', '-q', 'main');
    pushPull(setup.author, 15, pushed);
    const fixture = github([
      feeder(12, setup.heads[12] ?? ''),
      feeder(15, pushed),
      { number: 40, ref: 'train-2', sha: failed, autoMerge: true },
    ]);
    fixture.runs(failed, trainRun(900, failed, 'failure'));
    return { ...setup, fixture };
  };

  /**
   * Seen 2026-12-11: train 2 failed with #3035 and #3058 aboard. #3058 pushed, and #3035's agent got the run's failures,
   * which came from #3058. The pull request left aboard must be tested alone before its agent gets any failures.
   */
  test("Under merge = train, a failed two-member train whose other member pushed does not start the remaining one's agent", async () => {
    const { origin, checkout, heads, fixture } = await movedAfterFailure();
    const loop = await runLoop_3(checkout, fixture.dir, { mod: true });
    await expect
      .poll(() => contains(origin, heads[12] ?? '', 'refs/heads/split-40-a'), {
        timeout: 30_000,
      })
      .toBe(true);
    expect(loop.starts(12)).toBe(0);
  }, 90_000);
});

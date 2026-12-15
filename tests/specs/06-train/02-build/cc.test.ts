/** 06-train/02-build, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { expect } from 'vitest';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { commit } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { contains } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { fixTrains as fixTrains_1 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { git } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pushPull } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_1 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_1 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { branchHead } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { fixTrains as fixTrains_2 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { landOnMain as landOnMain_2 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repo } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { describe } from 'vitest';
import { landOnMain as landOnMain_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pathOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { bodyOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { listed } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { mutation } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { landOnMain as landOnMain_5 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_6 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_6 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import type { Listed } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { rmSync } from 'node:fs';
import { repos as repos_8 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_8 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { fixTrains as fixTrains_9 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { landOnMain as landOnMain_9 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_10 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_10 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { repos as repos_11 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import type { Sent } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { gitIn } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_13 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_13 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_14 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_14 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_15 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_15 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { fixTrains as fixTrains_16 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { onTestFinished } from 'vitest';
import { landOnMain as landOnMain_17 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_18 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_18 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_19 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_19 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { fixTrains as fixTrains_21 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { expect as expectTerminal } from 'curtaincall-cli';
import { vi } from 'vitest';
import { branch as branch_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { contains as contains_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { git as git_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { listed as listed_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { moveMain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened as opened_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed as pushed_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushTrain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo as repo_23 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { TRAIN_PR } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { startTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { branch as branch_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { closedPulls } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { contains as contains_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { git as git_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { listed as listed_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened as opened_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed as pushed_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import type { RunOn } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo as repo_24 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { commitOn } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { contains as contains_25 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_25 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_25 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened as opened_25 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { otherTrains } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed as pushed_25 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { contains as contains_26 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_26 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_26 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { git as git_26 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened as opened_26 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed as pushed_26 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { branch as branch_27 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { contains as contains_27 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_27 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_27 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed as pushed_27 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { execFileSync } from 'node:child_process';
import { contains as contains_28 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_28 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_28 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { git as git_28 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened as opened_28 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed as pushed_28 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { branchHead as branchHead_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { contains as contains_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { env as env_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { fixture as fixture_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { members } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { opened as opened_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { pushed as pushed_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { pushFixTrain } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { pushTrain as pushTrain_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { trainRepo as trainRepo_29 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { test } from 'curtaincall-cli/vitest';

/**
 * Under merge = "train", a train that failed with two pull requests on it names no culprit when one of them pushes
 * after the run: the one left still splits off, and only a fix train of one names it (#1805, #1856, #1975). Seen on
 * train 5, whose failure went to one rider's agent while the failing spec belonged to the other (#3135). Driven
 * through `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/failed-train-rider-moved', () => {
  /**
   * Train 5, pull request #41 on `train-5`, rode #12 and #15, and its run failed. #12 then pushed, so its new head is on
   * no train. #15 is not the culprit: it rides a fix train of its own first, and its agent starts only if that one fails.
   */
  test('Under merge = train, a failed two-rider train whose other rider pushed starts no agent and splits the rider left onto split-41-a', async () => {
    const { origin, author, checkout, heads } = await repos_1([12, 15]);
    const failed = buildBranch(author, 'train-5', [12, 15], heads);
    git(author, 'checkout', '-q', '-B', 'issue-12', heads[12] ?? '');
    const pushed = commit(author, 'more-12.txt');
    pushPull(author, 12, pushed);
    git(author, 'checkout', '-q', 'main');
    const fixture = github([
      feeder(12, pushed),
      feeder(15, heads[15] ?? ''),
      { number: 41, ref: 'train-5', sha: failed, autoMerge: true },
    ]);
    fixture.runs(failed, trainRun(900, failed, 'failure'));
    const loop = await runLoop_1(checkout, fixture.dir, { mod: true });
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(4);
    expect(loop.starts(15)).toBe(0);
    await expect
      .poll(() => fixTrains_1(origin), { timeout: 30_000 })
      .toContain('split-41-a');
    expect(contains(origin, heads[15] ?? '', 'refs/heads/split-41-a')).toBe(
      true,
    );
    expect(contains(origin, pushed, 'refs/heads/split-41-a')).toBe(false);
  }, 90_000);
});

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
   * The loop's train tick runs the split, so a failed batch moves on its own without anyone stepping in. Each half gets
   * its own branch, named after the failed train's pull request #40 (#2580).
   */
  test('Under merge = train, a failed two-member train becomes two split-* branches', async () => {
    const { origin, fixture } = await failedTrain([12, 15]);
    await runLoop(fixture.dir);
    await expect
      .poll(() => fixTrains_2(origin), { timeout: 30_000 })
      .toEqual(['split-40-a', 'split-40-b']);
  }, 90_000);

  /**
   * A failed run is never retried (#1961), so main moving right after a failed train must not rebuild it with the same
   * pull requests. The loop splits it into fix trains and leaves `train` at the head that failed (#2273).
   */
  test('Under merge = train, a failed train of two pull requests splits even when main moved after it failed', async () => {
    const { origin, author, fixture, train } = await failedTrain([12, 15]);
    fixture.mainHead(landOnMain_2(author));
    await runLoop(fixture.dir);
    await expect
      .poll(() => fixTrains_2(origin), { timeout: 30_000 })
      .toEqual(['split-40-a', 'split-40-b']);
    expect(branchHead(origin, 'train')).toBe(train);
  }, 90_000);
});

/**
 * When main's run fails, every train built on that main is suspect: its result says nothing about its riders. Runners
 * are scarce, so tf cancels those trains' runs at once, drops their splits, and starts no new train or split until the
 * fixer's change lands. Trains built before main broke run on and land as usual (#3542, #2462). Driven through `tf run`
 * against a local origin and fixture GitHub (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/train/failing-main', () => {
  const { repos, runLoop } = sharedLoop();

  // The fixer's `red` issue, as tf files it: its body names the commit main's run failed on (#2464).
  const failingAt = (fixture: ReturnType<typeof github>, sha: string) =>
    fixture.write('issues?labels=red&state=open&per_page=100.json', [
      {
        number: 14,
        title: `main fails at ${sha.slice(0, 7)}`,
        body: `tests.yml run 7 on main failed at ${sha}: https://github.com/thekevinscott/twilightfactory/actions/runs/7`,
        labels: [{ name: 'red' }],
        state: 'open',
      },
    ]);

  // A tests run on main as GitHub lists it among all of the repository's runs.
  const mainRun = (id: number, sha: string, conclusion: string) => ({
    ...trainRun(id, sha, conclusion),
    name: 'Tests',
    display_title: 'Tests',
    path: '.github/workflows/tests.yml',
    event: 'workflow_dispatch',
    head_branch: 'main',
    run_attempt: 1,
    pull_requests: [],
  });

  /** What tf does with the trains while main fails (#3542). */
  describe('Under merge = train, while main fails', () => {
    /**
     * A later run on main passed while the fixer is still open, so main no longer fails and the train goes again. The
     * fixer rides its own fork either way (#3650).
     */
    test('It builds a train once a run on a later main passes, while the red issue is still open', async () => {
      const { origin, author, main, heads } = await repos([12]);
      const later = landOnMain_3(author, 'later.txt');
      const fixture = github([feeder(12, heads[12] ?? '')]);
      fixture.mainHead(later);
      failingAt(fixture, main);
      fixture.write('actions/runs.json', {
        total_count: 2,
        workflow_runs: [
          mainRun(8, later, 'success'),
          mainRun(7, main, 'failure'),
        ],
      });
      await runLoop(fixture.dir);
      await expect
        .poll(() => branchHead(origin, 'train'), { timeout: 40_000 })
        .not.toBe('');
    }, 90_000);
  });
});

/**
 * The fixer's pull request skips the regular train. When main fails, tf files a `red` issue and its agent's pull
 * request fixes main, so it must not wait behind a train in flight or ride with others that could fail it. tf tests it
 * on its own, as a fork, and lands it as soon as its tests pass (#2465). Driven through `tf run` against a local origin
 * and fixture GitHub (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/train/fixer-train', () => {
  const { repos, runLoop } = sharedLoop();

  // Issue #14 is the fixer's `red` issue; pull request #15, from its branch issue-14, is the fixer's pull request.
  const FIXER_ISSUE = {
    number: 14,
    title: 'main fails at 1234567',
    body: 'tests.yml run 9 on main failed',
    labels: [{ name: 'red' }],
    state: 'open',
  };

  const withFixer = (fixture: ReturnType<typeof github>) =>
    fixture.write('issues?labels=red&state=open&per_page=100.json', [
      FIXER_ISSUE,
    ]);

  /** A fixer's pull request under trains (#2465). */
  describe("Under merge = train, the fixer's pull request", () => {
    /**
     * A train in flight leaves `train` alone, so any other pull request waits for it. The fixer's doesn't: it gets a
     * fork of its own on main at once, whose pull request into main lands it when its run passes.
     */
    test('gets a fork of its own with auto-merge on while a train is in flight, and the train is left alone', async () => {
      const { origin, author, heads } = await repos([12, 15]);
      const train = buildBranch(author, 'train', [12], heads);
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        { number: 15, ref: 'issue-14', sha: heads[15] ?? '' },
        { number: 40, ref: 'train', sha: train, autoMerge: true },
      ]);
      fixture.runs(train, trainRun(9, train, null, 'in_progress'));
      fixture.write(
        'pulls.json',
        listed({ number: 41, ref: 'fork-15', sha: '' }),
      );
      withFixer(fixture);
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => branchHead(origin, 'fork-15'), { timeout: 30_000 })
        .not.toBe('');
      expect(contains(origin, heads[15] ?? '', 'refs/heads/fork-15')).toBe(
        true,
      );
      expect(contains(origin, heads[12] ?? '', 'refs/heads/fork-15')).toBe(
        false,
      );
      await expect
        .poll(
          () =>
            loop
              .sent()
              .some(request => mutation(request, 'enablePullRequestAutoMerge')),
          { timeout: 30_000 },
        )
        .toBe(true);
      const opened = loop
        .sent()
        .filter(
          request => request.method === 'POST' && pathOf(request) === '/pulls',
        );
      expect(
        opened.map(request => [bodyOf(request).head, bodyOf(request).base]),
      ).toEqual([['fork-15', 'main']]);
      expect(branchHead(origin, 'train')).toBe(train);
    }, 90_000);

    /** With no train open, the next train is built without the fixer's pull request, which is tested on its own. */
    test('stays off the regular train built beside it', async () => {
      const { origin, heads } = await repos([12, 15]);
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        { number: 15, ref: 'issue-14', sha: heads[15] ?? '' },
      ]);
      withFixer(fixture);
      await runLoop(fixture.dir);
      await expect
        .poll(() => branchHead(origin, 'train'), { timeout: 30_000 })
        .not.toBe('');
      await expect
        .poll(() => branchHead(origin, 'fork-15'), { timeout: 30_000 })
        .not.toBe('');
      expect(contains(origin, heads[12] ?? '', 'refs/heads/train')).toBe(true);
      expect(contains(origin, heads[15] ?? '', 'refs/heads/train')).toBe(false);
    }, 90_000);
  });
});

/**
 * A fix train of one pull request whose run failed names that pull request the culprit, even when main moves before
 * tf's next tick (#2231). Before, the fix train behind main was rebuilt and tested again, so the culprit got no agent
 * and its failed run was retried, against #1961. Driven through `tf run` against a local origin and fixture GitHub
 * (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/train/fix-train-culprit-main-moved', () => {
  const { repos, runLoop } = sharedLoop();

  // `split-40-b`, a half of failed train #40, built from main with #12, its pull request #41 and its run 900 failed;
  // then main moved on by one commit.
  const failedBehindMain = async () => {
    const setup = await repos([12]);
    const failed = buildBranch(setup.author, 'split-40-b', [12], setup.heads);
    const fixture = github([
      feeder(12, setup.heads[12] ?? ''),
      { number: 41, ref: 'split-40-b', sha: failed, autoMerge: true },
    ]);
    fixture.runs(failed, trainRun(900, failed, 'failure'));
    const main = landOnMain_5(setup.author);
    fixture.mainHead(main);
    return { ...setup, failed, fixture, main };
  };

  /**
   * Once its agent answered the failed run with a comment and no push, as when only flaky specs failed, main having moved
   * frees the culprit: the fix train is rebuilt on the newer main, as a held culprit rides again (#1992).
   */
  test('Under merge = train, a failed one-member fix train behind main is rebuilt once its agent answered the run', async () => {
    const { origin, heads, fixture, main } = await failedBehindMain();
    fixture.tfComment(12, '2026-12-02T00:20:00Z');
    await runLoop(fixture.dir);
    await expect
      .poll(
        () =>
          contains(origin, main, 'refs/heads/split-40-b') ||
          contains(origin, main, 'refs/heads/train'),
        { timeout: 30_000 },
      )
      .toBe(true);
    expect(
      contains(origin, heads[12] ?? '', 'refs/heads/split-40-b') ||
        contains(origin, heads[12] ?? '', 'refs/heads/train'),
    ).toBe(true);
  }, 90_000);
});

/**
 * A fix train whose members have all left, as when a culprit's agent pushes a fix, is deleted by the train tick (#2051).
 * That deletion is what lets the pushed pull request ride the regular train again: while its old commits sit in an open
 * fix train, it stays a suspect and is kept off every train. Driven through `tf run` against a local origin and fixture
 * GitHub (#2370).
 */
describe('merging/train/fix-train-deleted', () => {
  /**
   * One tick deletes the emptied fix train and puts the culprit's pushed head on the regular train. If the deletion broke,
   * the culprit would stay a suspect forever and never land.
   */
  test("Under merge = train, a fix train whose culprit pushed a fix is deleted, and the culprit's new head rides the regular train", async () => {
    const { origin, author, checkout, heads } = await repos_6([12, 15]);
    const fixTrain = buildBranch(author, 'split-40-a', [12], heads);
    git(author, 'checkout', '-q', 'issue-12');
    const fixed = commit(author, 'pull-12-fix.txt');
    pushPull(author, 12, fixed);
    git(author, 'checkout', '-q', 'main');
    const fixture = github([
      feeder(12, fixed),
      feeder(15, heads[15] ?? ''),
      { number: 41, ref: 'split-40-a', sha: fixTrain, autoMerge: true },
    ]);
    await runLoop_6(checkout, fixture.dir);
    await expect
      .poll(() => branchHead(origin, 'split-40-a'), { timeout: 30_000 })
      .toBe('');
    await expect
      .poll(() => contains(origin, fixed, 'refs/heads/train'), {
        timeout: 30_000,
      })
      .toBe(true);
  }, 90_000);
});

/**
 * A suspect that a fix-train rebuild leaves out, because it conflicts with the new main, stays off the regular train
 * until its agent pushes (#2234). It extends #1804, which kept a suspect out only while its commits sat in a fix train.
 * Driven through `tf run` against a local origin and fixture GitHub (#2370). The file's tests share one loop, reset
 * between them (#3677).
 */
describe('merging/train/fix-train-dropped-suspect', () => {
  const { repos, runLoop } = sharedLoop();

  /**
   * Seen 2026-12-09: two suspects dropped from a rebuilt fix train rode the next regular train before their agents had
   * merged main in, and two trains failed with both aboard. A dropped suspect has no verdict yet, so it must wait for its
   * agent's push; once that push lands, it rides. GitHub still reports #12 as clean; only git finds the conflict.
   */
  test('A suspect left out of a fix-train rebuild for conflicting stays off the regular train until its agent pushes', async () => {
    const { origin, author, heads } = await repos([12, 15]);
    const fixTrain = buildBranch(author, 'split-40-a', [12, 15], heads);
    const pulls = (twelve: string, fix: Listed) => [
      feeder(12, twelve),
      feeder(15, heads[15] ?? ''),
      fix,
    ];
    const fixture = github(
      pulls(heads[12] ?? '', {
        number: 41,
        ref: 'split-40-a',
        sha: fixTrain,
        autoMerge: true,
        conflicting: true,
      }),
    );
    fixture.runs(fixTrain, trainRun(9, fixTrain, 'success'));
    writeFileSync(path.join(author, 'pull-12.txt'), 'from main\n');
    git(author, 'add', 'pull-12.txt');
    git(author, 'commit', '-q', '-m', 'from main');
    git(author, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    const main = git(author, 'rev-parse', 'HEAD');
    fixture.mainHead(main);

    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => contains(origin, main, 'refs/heads/split-40-a'), {
        timeout: 30_000,
      })
      .toBe(true);
    expect(contains(origin, heads[12] ?? '', 'refs/heads/split-40-a')).toBe(
      false,
    );
    expect(contains(origin, heads[15] ?? '', 'refs/heads/split-40-a')).toBe(
      true,
    );
    const rebuilt = git(origin, 'rev-parse', 'refs/heads/split-40-a');
    fixture.listPulls(
      pulls(heads[12] ?? '', {
        number: 41,
        ref: 'split-40-a',
        sha: rebuilt,
        autoMerge: true,
      }),
    );
    const trainOpened = () =>
      loop
        .sent()
        .some(
          request =>
            request.method === 'POST' &&
            pathOf(request) === '/pulls' &&
            bodyOf(request).head === 'train',
        );
    const settled = loop.ticks();
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(settled + 6);
    expect(trainOpened()).toBe(false);
    expect(contains(origin, heads[12] ?? '', 'refs/heads/train')).toBe(false);

    git(author, 'checkout', '-q', 'issue-12');
    try {
      git(author, 'merge', '-q', 'main');
    } catch {
      commit(author, 'pull-12.txt');
    }
    const pushed = git(author, 'rev-parse', 'HEAD');
    git(author, 'checkout', '-q', 'main');
    pushPull(author, 12, pushed);
    fixture.listPulls(
      pulls(pushed, {
        number: 41,
        ref: 'split-40-a',
        sha: rebuilt,
        autoMerge: true,
      }),
    );
    await expect
      .poll(() => contains(origin, pushed, 'refs/heads/train'), {
        timeout: 30_000,
      })
      .toBe(true);
  }, 120_000);

  /**
   * A rebuild that leaves a suspect out writes no record of it on the fix train (#2270). The regular train derives the
   * dropped suspect from git instead, so no bookkeeping commit lands on main with the fix train. Each merge names the
   * pull request's branch, as a regular train's does, so tf throughput can count its issue (#2727).
   */
  test('A fix-train rebuild that leaves a suspect out adds no commit beyond its merges', async () => {
    const { origin, author, heads } = await repos([12, 15]);
    const fixTrain = buildBranch(author, 'split-40-a', [12, 15], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      {
        number: 41,
        ref: 'split-40-a',
        sha: fixTrain,
        autoMerge: true,
        conflicting: true,
      },
    ]);
    fixture.runs(fixTrain, trainRun(9, fixTrain, 'success'));
    writeFileSync(path.join(author, 'pull-12.txt'), 'from main\n');
    git(author, 'add', 'pull-12.txt');
    git(author, 'commit', '-q', '-m', 'from main');
    git(author, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    const main = git(author, 'rev-parse', 'HEAD');
    fixture.mainHead(main);

    await runLoop(fixture.dir);
    await expect
      .poll(() => contains(origin, main, 'refs/heads/split-40-a'), {
        timeout: 30_000,
      })
      .toBe(true);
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
  }, 120_000);
});

/**
 * Under merge = "train", a split that can't open its fix trains' pull requests must not stop every other train (#2389).
 * A failed fix train whose lowest pull request had left it split every tick: the split rebuilt no branch under its
 * pull request, so its failed run stayed, and GitHub refused the new fix trains' pull requests. Each split counted as a
 * started run, so the regular train waited, and nothing landed for hours. Driven through `tf run` against a local
 * origin and fixture GitHub (#2370).
 */
describe('merging/train/fix-train-no-pull-request', () => {
  /**
   * #12 pushes after its fix train split-40-a of #12, #15 and #18 failed, so the split goes to split-40-aa and
   * split-40-ab, and GitHub refuses both their pull requests. #20, in no fix train, must still ride a regular train, and
   * tf reports that a fix train has no pull request.
   */
  test('Under merge = train, a split whose fix trains get no pull request still lets the regular train build', async () => {
    const { origin, author, checkout, heads } = await repos_8([12, 15, 18, 20]);
    const failed = buildBranch(author, 'split-40-a', [12, 15, 18], heads);
    git(author, 'checkout', '-q', 'issue-12');
    const pushed = commit(author, 'pull-12-again.txt');
    pushPull(author, 12, pushed);
    git(author, 'checkout', '-q', 'main');
    const fixture = github([
      feeder(12, pushed),
      feeder(15, heads[15] ?? ''),
      feeder(18, heads[18] ?? ''),
      feeder(20, heads[20] ?? ''),
      { number: 41, ref: 'split-40-a', sha: failed, autoMerge: true },
    ]);
    fixture.runs(failed, trainRun(7, failed, 'failure'));
    fixture.failedJob(7);
    // GitHub refuses every pull request tf opens.
    rmSync(
      path.join(fixture.dir, 'api.github.com', 'repos', repo, 'pulls.json'),
    );
    fixture.write('pulls.422.json', { message: 'Validation Failed' });
    const loop = await runLoop_8(checkout, fixture.dir);
    await expect
      .poll(() => contains(origin, heads[20] ?? '', 'refs/heads/train'), {
        timeout: 30_000,
      })
      .toBe(true);
    await expect
      .poll(loop.output, { timeout: 30_000 })
      .toContain('tf: train: a fix train has no pull request');
  }, 90_000);
});

/**
 * A fix train that conflicts with main is rebuilt on main by the train tick itself (#2050). One merely behind main is
 * left as it is: main doesn't require branches up to date, so it lands once its tests pass (#2462). Driven through `tf
 * run` against a local origin and fixture GitHub (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/train/fix-train-rebuild-tick', () => {
  const { repos, runLoop } = sharedLoop();

  // A green fix train split-40-a of #12 and #15, open as pull request #41, and whether GitHub says #41 conflicts with main.
  const greenFixTrain = async (conflicting = false) => {
    const { origin, author, checkout, heads } = await repos([12, 15]);
    const fixTrain = buildBranch(author, 'split-40-a', [12, 15], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      {
        number: 41,
        ref: 'split-40-a',
        sha: fixTrain,
        autoMerge: true,
        conflicting,
      },
    ]);
    fixture.runs(fixTrain, trainRun(9, fixTrain, 'success'));
    return { origin, author, checkout, heads, fixTrain, fixture };
  };

  /**
   * A fix train that conflicts with main can't land, so a tick rebuilds it on the new main with the same pull requests,
   * or it sits blocked and its members stay off every regular train (#2462).
   */
  test('Under merge = train, a tick rebuilds a fix train that conflicts with main on the new main with the same pull requests', async () => {
    const { origin, author, heads, fixture } = await greenFixTrain(true);
    const main = landOnMain_9(author);
    await runLoop(fixture.dir);
    await expect
      .poll(() => contains(origin, main, 'refs/heads/split-40-a'), {
        timeout: 30_000,
      })
      .toBe(true);
    for (const head of [heads[12], heads[15]]) {
      expect(contains(origin, head ?? '', 'refs/heads/split-40-a')).toBe(true);
    }
  }, 90_000);

  /**
   * A fix train keeps its branch and pull request when its lowest-numbered member leaves, as a closed pull request does
   * (#2230). Renamed after the next member, the rebuild pushed a branch with no pull request and no run, and that member
   * sat on no train at all. No other train branch appears. It conflicts with main, since one merely behind main isn't rebuilt (#2462).
   */
  test('Under merge = train, a fix train rebuilt after its lowest member leaves keeps its branch and holds the rest', async () => {
    const { origin, author, heads, fixTrain, fixture } =
      await greenFixTrain(true);
    const main = landOnMain_9(author);
    fixture.listPulls([
      feeder(15, heads[15] ?? ''),
      {
        number: 41,
        ref: 'split-40-a',
        sha: fixTrain,
        autoMerge: true,
        conflicting: true,
      },
    ]);
    await runLoop(fixture.dir);
    await expect
      .poll(() => contains(origin, main, 'refs/heads/split-40-a'), {
        timeout: 30_000,
      })
      .toBe(true);
    expect(contains(origin, heads[15] ?? '', 'refs/heads/split-40-a')).toBe(
      true,
    );
    expect(fixTrains_9(origin)).toEqual(['split-40-a']);
  }, 90_000);
});

/**
 * Under merge = "train", a fix train of several pull requests whose run failed splits again on the next tick, so a
 * failed batch of three or more keeps narrowing until one pull request is named the culprit (#2049). Driven through
 * `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/fix-train-split-tick', () => {
  /**
   * A failed batch of three or more always finds its culprit through a second split. If the tick skipped a failed fix
   * train, its members would wait forever: they are suspects, so they never ride the regular train, and no culprit is
   * named, so no agent starts.
   */
  test('Under merge = train, a tick on a failed fix train split-40-a of two pull requests splits it into split-40-aa and split-40-ab, one per pull request', async () => {
    const { origin, author, checkout, heads } = await repos_10([12, 15, 18]);
    const fixTrain = buildBranch(author, 'split-40-a', [12, 15], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      feeder(18, heads[18] ?? ''),
      { number: 41, ref: 'split-40-a', sha: fixTrain, autoMerge: true },
    ]);
    fixture.runs(fixTrain, trainRun(900, fixTrain, 'failure'));
    const loop = await runLoop_10(checkout, fixture.dir);
    const opened = () =>
      loop
        .sent()
        .flatMap(request =>
          request.method === 'POST' && pathOf(request) === '/pulls'
            ? [bodyOf(request).head]
            : [],
        );
    await expect
      .poll(opened, { timeout: 30_000 })
      .toEqual(expect.arrayContaining(['split-40-aa', 'split-40-ab']));
    const inside = (branch: string) =>
      [12, 15, 18].map(number =>
        contains(origin, heads[number] ?? '', `refs/heads/${branch}`),
      );
    expect(inside('split-40-aa')).toEqual([true, false, false]);
    expect(inside('split-40-ab')).toEqual([false, true, false]);
  }, 90_000);
});

/**
 * Forking a train: `tf fork <N>` starts a fix train that holds only pull request N, built on main and tested on its
 * own, and takes N off the regular train. It exists so a pull request stuck on a train that keeps failing whole, as
 * #2291 was on #2390, can land by itself (#2447). Driven through `tf fork` against a local origin and fixture GitHub
 * (#2370).
 */
describe('merging/train/fork-train', () => {
  // An origin with #12 and #15 on the regular train, its pull request #40 in the middle of its run, and `tf fork 15`
  // run in tf's checkout. GitHub answers the new pull request as #41.
  const forked = async () => {
    const { origin, author, checkout, heads } = await repos_11([12, 15]);
    const train = buildBranch(author, 'train', [12, 15], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      { number: 40, ref: 'train', sha: train, autoMerge: true },
    ]);
    fixture.runs(train, trainRun(9, train, null, 'in_progress'));
    fixture.write(
      'pulls.json',
      listed({ number: 41, ref: 'fork-15', sha: '' }),
    );
    const { log } = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture.dir, log, 'gho_fork'),
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    await promisify(execFile)(cli[0], [...cli.slice(1), 'fork', '15'], {
      cwd: checkout,
      env,
      encoding: 'utf8',
    });
    return { origin, heads, sent: requestLog(log) as Sent[] };
  };

  /** Forking one pull request off a regular train in flight (#2447). */
  describe('Under merge = train, forking pull request A off a train in flight that carries it', () => {
    /**
     * A leaves the regular train: it is rebuilt on main without A and keeps its other riders, so a failure of either
     * train no longer holds back the other.
     */
    test('takes A off the regular train and keeps the others on it', async () => {
      const { origin, heads } = await forked();
      expect(contains(origin, heads[15] ?? '', 'refs/heads/train')).toBe(false);
      expect(contains(origin, heads[12] ?? '', 'refs/heads/train')).toBe(true);
    }, 60_000);
  });
});

/**
 * A second regular train that leaves a pull request out, because it conflicts with another of its pull requests, does
 * not keep it (#2721). Seen 2026-12-10: train-fix-2682 was asked for 15 pull requests and merged 11; its body still
 * listed all 15, and the 4 left out rode no train after it, though each merged cleanly onto main. Driven through `tf
 * run` against a local origin and fixture GitHub (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/train/next-train-left-out', () => {
  const { repos, runLoop } = sharedLoop();

  const hourAgo = () => new Date(Date.now() - 60 * 60_000);

  // #12 rides a train in flight. #13 and #14 have waited an hour behind it, and both write shared.txt, so whichever
  // merges second conflicts. Each merges cleanly onto main alone.
  const setUp = async () => {
    const committed = hourAgo();
    const made = await repos([12, 13, 14], 'train', committed);
    const { author, heads } = made;
    for (const number of [13, 14]) {
      git(author, 'checkout', '-q', `issue-${number}`);
      writeFileSync(path.join(author, 'shared.txt'), `from #${number}\n`);
      git(author, 'add', 'shared.txt');
      gitIn(
        author,
        { ...process.env, GIT_COMMITTER_DATE: committed.toISOString() },
        ['commit', '-q', '-m', `shared from #${number}`],
      );
      heads[number] = git(author, 'rev-parse', 'HEAD');
      git(
        author,
        'push',
        '-q',
        '--force',
        'origin',
        `HEAD:refs/pull/${number}/head`,
        `HEAD:refs/heads/issue-${number}`,
      );
    }
    git(author, 'checkout', '-q', 'main');
    return made;
  };

  const opening = (sent: Sent[], head: string) =>
    sent.find(
      request =>
        request.method === 'POST' &&
        pathOf(request) === '/pulls' &&
        bodyOf(request).head === head,
    );

  /** What tf does with a pull request a second train couldn't merge (#2721). */
  describe('Under merge = train, a pull request left out of a second train', () => {
    /**
     * Once the train in flight lands, the next regular train carries #14: it merges onto main, and it was never on the
     * second train, so nothing holds it back.
     */
    test('rides the next regular train', async () => {
      const { origin, author, heads } = await setUp();
      const train = buildBranch(author, 'train', [12], heads);
      const fixture = github([
        ...[12, 13, 14].map(number => feeder(number, heads[number] ?? '')),
        { number: 40, ref: 'train', sha: train, autoMerge: true },
      ]);
      fixture.runs(train, trainRun(9, train, null, 'in_progress'));
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => opening(loop.sent(), 'train-2'), { timeout: 30_000 })
        .toBeDefined();
      const second = git(origin, 'rev-parse', 'refs/heads/train-2');

      git(origin, 'update-ref', 'refs/heads/main', train);
      fixture.mainHead(train);
      fixture.runs(second, trainRun(10, second, null, 'in_progress'));
      fixture.listPulls([
        feeder(13, heads[13] ?? ''),
        feeder(14, heads[14] ?? ''),
        { number: 41, ref: 'train-2', sha: second, autoMerge: true },
      ]);
      await expect
        .poll(() => contains(origin, heads[14] ?? '', 'refs/heads/train'), {
          timeout: 30_000,
        })
        .toBe(true);
      expect(contains(origin, heads[13] ?? '', 'refs/heads/train')).toBe(false);
    }, 120_000);
  });
});

/**
 * A member of a failed train that its split leaves out, because it conflicts with another member and not with main,
 * still has no verdict, so it stays off the regular train (#2731). #2721 let a pull request a fix train left out ride
 * whenever it merges onto main; that is right for a second train's left-outs, which were never on a failed train, but
 * it freed suspects too (#1804, #2234). Seen 2026-12-09: train 3161c472 failed twice that way. Driven through `tf run`
 * against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/split-sibling-conflict', () => {
  /**
   * Train #40 failed with #12, #13 and #14. Its half split-40-a was asked for #12 and #13, but both write shared.txt, so
   * it merged only #13. #12 merges onto main alone. #15 was never on a train and rides, so the regular train gets built.
   */
  test('A suspect a split left out for conflicting with another member stays off the regular train', async () => {
    const { origin, author, checkout, heads } = await repos_13([
      12, 13, 14, 15,
    ]);
    for (const number of [12, 13]) {
      git(author, 'checkout', '-q', `issue-${number}`);
      writeFileSync(path.join(author, 'shared.txt'), `from #${number}\n`);
      git(author, 'add', 'shared.txt');
      git(author, 'commit', '-q', '-m', `shared from #${number}`);
      heads[number] = git(author, 'rev-parse', 'HEAD');
      git(
        author,
        'push',
        '-q',
        '--force',
        'origin',
        `HEAD:refs/pull/${number}/head`,
        `HEAD:refs/heads/issue-${number}`,
      );
    }
    git(author, 'checkout', '-q', 'main');
    const halfA = buildBranch(author, 'split-40-a', [13], heads);
    const halfB = buildBranch(author, 'split-40-b', [14], heads);
    const fixture = github([
      ...[12, 13, 14, 15].map(number => feeder(number, heads[number] ?? '')),
      { number: 41, ref: 'split-40-a', sha: halfA, autoMerge: true },
      { number: 42, ref: 'split-40-b', sha: halfB, autoMerge: true },
    ]);
    fixture.runs(halfA, trainRun(9, halfA, null, 'in_progress'));
    fixture.runs(halfB, trainRun(10, halfB, null, 'in_progress'));

    await runLoop_13(checkout, fixture.dir);
    await expect
      .poll(() => contains(origin, heads[15] ?? '', 'refs/heads/train'), {
        timeout: 30_000,
      })
      .toBe(true);
    expect(contains(origin, heads[12] ?? '', 'refs/heads/train')).toBe(false);
  }, 90_000);
});

/**
 * One regular train pull request can fail more than once while the halves of its first split are still open (#2722).
 * Its second split must start halves of its own and leave the first split's halves and their members alone. Driven
 * through `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/split-twice', () => {
  // The head of each pull request tf opened.
  const opened = (sent: Sent[]) =>
    sent.flatMap(request =>
      request.method === 'POST' && pathOf(request) === '/pulls'
        ? [String(bodyOf(request).head)]
        : [],
    );

  /** A train's second split while its first split's halves are open (#2722). */
  describe('Under merge = train, a train that fails twice splits into new halves each time', () => {
    /**
     * Train #40 failed with #12 and #15, which ride split-40-a and split-40-b. It was rebuilt with #18 and #21 and failed
     * again. The second split opens two new branches, and split-40-a and split-40-b still carry #12 and #15.
     */
    test('A second failure of train #40 splits #18 and #21 onto new branches and keeps #12 and #15 on split-40-a and split-40-b', async () => {
      const { origin, author, checkout, heads } = await repos_14([
        12, 15, 18, 21,
      ]);
      const halfA = buildBranch(author, 'split-40-a', [12], heads);
      const halfB = buildBranch(author, 'split-40-b', [15], heads);
      const train = buildBranch(author, 'train', [18, 21], heads);
      const fixture = github([
        ...[12, 15, 18, 21].map(number => feeder(number, heads[number] ?? '')),
        { number: 40, ref: 'train', sha: train, autoMerge: true },
        { number: 41, ref: 'split-40-a', sha: halfA, autoMerge: true },
        { number: 42, ref: 'split-40-b', sha: halfB, autoMerge: true },
      ]);
      fixture.runs(train, trainRun(900, train, 'failure'));
      const loop = await runLoop_14(checkout, fixture.dir);
      await expect
        .poll(() => opened(loop.sent()).length, { timeout: 30_000 })
        .toBe(2);
      const second = opened(loop.sent());
      expect(
        second.filter(head => head === 'split-40-a' || head === 'split-40-b'),
      ).toEqual([]);
      expect([
        contains(origin, heads[12] ?? '', 'refs/heads/split-40-a'),
        contains(origin, heads[15] ?? '', 'refs/heads/split-40-b'),
      ]).toEqual([true, true]);
      expect(
        second.map(head => [
          contains(origin, heads[18] ?? '', `refs/heads/${head}`),
          contains(origin, heads[21] ?? '', `refs/heads/${head}`),
        ]),
      ).toEqual([
        [true, false],
        [false, true],
      ]);
      expect(git(origin, 'rev-parse', 'refs/heads/split-40-a')).toBe(halfA);
    }, 90_000);
  });
});

/**
 * A feeder that merges cleanly but whose merge commit git can't write is an error, not a conflict (#1905). tf used to
 * leave it out, push main's head as train, and open nothing, without a word. Driven through `tf run` against a local
 * origin and fixture GitHub (#2370).
 */
describe('merging/train/train-build-error', () => {
  /**
   * A merge that fails for a reason other than a conflict, here a signer that can't sign, as a loop without the bot's key
   * has, must fail loudly with git's reason. Pushing a train without the pull request would hide the problem.
   */
  test('A feeder that merges cleanly but whose merge commit git refuses to write fails the tick with git’s reason and pushes no train', async () => {
    const { origin, checkout, heads } = await repos_15([12]);
    git(checkout, 'config', 'commit.gpgsign', 'true');
    git(checkout, 'config', 'gpg.program', 'false');
    git(checkout, 'config', 'gpg.format', 'openpgp');
    const fixture = github([feeder(12, heads[12] ?? '')]);
    const loop = await runLoop_15(checkout, fixture.dir);
    await expect
      .poll(loop.output, { timeout: 30_000 })
      .toMatch(/gpg failed to sign/);
    expect(branchHead(origin, 'train')).toBe('');
    expect(
      loop
        .sent()
        .some(
          request => request.method === 'POST' && pathOf(request) === '/pulls',
        ),
    ).toBe(false);
  }, 90_000);
});

/**
 * A cancelled "Train tests" run counts as neither passed nor failed, for the train and for fix trains alike (#2232).
 * Counted as failed, it splits innocent riders; counted as passed, a fix train waits for a landing that never comes,
 * since the required check didn't pass. Driven through `tf run` against a local origin and fixture GitHub (#2370). The
 * file's tests share one loop, reset between them (#3677).
 */
describe('merging/train/train-cancelled', () => {
  const { repos, runLoop } = sharedLoop();

  // The branch, open as pull request #40, whose head run GitHub cancelled. A fix train is split-39-a, a half of train #39.
  const cancelled = async (pulls: number[], branch: string) => {
    const { origin, author, checkout, heads } = await repos(pulls);
    const head = buildBranch(author, branch, pulls, heads);
    const fixture = github([
      ...pulls.map(number => feeder(number, heads[number] ?? '')),
      { number: 40, ref: branch, sha: head, autoMerge: true },
    ]);
    fixture.runs(head, trainRun(900, head, 'cancelled'));
    return { origin, checkout, head, fixture };
  };

  /** The train's side: a cancelled run is not a failure, so tf neither splits the train nor blames a rider. */
  describe('A train whose head run was cancelled', () => {
    /** Two riders would split into two fix trains on a failure. A cancel must not split them. */
    test('Under merge = train, ticks on a cancelled two-rider train make no fix trains', async () => {
      const { origin, fixture } = await cancelled([12, 15], 'train');
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(6);
      expect(fixTrains_16(origin)).toEqual([]);
    }, 90_000);

    /** One rider would be held as the culprit on a failure. A cancel must not hold it or send it to its agent. */
    test('Under merge = train, ticks on a cancelled one-rider train name no culprit', async () => {
      const { origin, fixture } = await cancelled([12], 'train');
      const loop = await runLoop(fixture.dir, { mod: true });
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(6);
      expect(fixTrains_16(origin)).toEqual([]);
      expect(loop.starts(12)).toBe(0);
      expect(await loop.prompt(12)).not.toContain('/actions/runs/900');
    }, 90_000);
  });

  /** The fix train's side: a cancelled run is not a pass, so a fix train on the current main is tested again. */
  describe('A fix train whose head run was cancelled', () => {
    /**
     * The required check never passed, so auto-merge never lands it. A tick rebuilds it, which pushes a new head and
     * starts a new run, rather than leaving it to wait.
     */
    test('Under merge = train, a tick rebuilds a cancelled fix train on the current main', async () => {
      const { origin, head, fixture } = await cancelled([12, 15], 'split-39-a');
      await runLoop(fixture.dir);
      await expect
        .poll(() => branchHead(origin, 'split-39-a'), { timeout: 30_000 })
        .not.toBe(head);
      expect(fixTrains_16(origin)).toEqual(['split-39-a']);
    }, 90_000);
  });
});

/**
 * A failed train's lone culprit holds back only itself (#1961). The pull requests waiting behind it ride the next train
 * while its agent works on a fix, and main moving (#1992) or a pushed fix (#2052) puts it back on a train. Driven
 * through `tf run` against a local origin and fixture GitHub (#2370). The file's tests share one loop, reset between
 * them (#3677).
 */
describe('merging/train/train-culprit-held', () => {
  const { repos, runLoop } = sharedLoop();

  // GitHub's side of a train pull request #40: it lists origin's train head, with no run until the spec writes one, and
  // drops out of the list once train holds nothing beyond main.
  const followTrain = (
    origin: string,
    fixture: ReturnType<typeof github>,
    feeders: Listed[],
  ) => {
    let open = feeders;
    let last = '';
    const sync = () => {
      const head = branchHead(origin, 'train');
      const pulls =
        head === '' || contains(origin, head, 'refs/heads/main')
          ? open
          : [...open, { number: 40, ref: 'train', sha: head, autoMerge: true }];
      const text = JSON.stringify(pulls);
      if (text !== last) {
        last = text;
        fixture.listPulls(pulls);
      }
    };
    sync();
    const timer = setInterval(sync, 200);
    onTestFinished(() => clearInterval(timer));
    return (next: Listed[]) => {
      open = next;
      sync();
    };
  };

  // Train pull request #40 holds only #12, and its run 7 failed. The other pull requests wait behind it.
  const held = async (pulls: number[]) => {
    const setup = await repos(pulls);
    const train = buildBranch(setup.author, 'train', [12], setup.heads);
    const fixture = github([]);
    fixture.runs(train, trainRun(7, train, 'failure'));
    fixture.failedJob(7);
    const feeders = pulls.map(number =>
      feeder(number, setup.heads[number] ?? ''),
    );
    const list = followTrain(setup.origin, fixture, feeders);
    return { ...setup, train, fixture, feeders, list };
  };

  /** While its agent works, the culprit stays off train and the pull requests behind it move on. */
  describe('A held culprit', () => {
    /** The next train is built from the waiting pull requests, and the culprit is left off it. */
    test("Under merge = train, a failed one-rider train whose culprit hasn't pushed is rebuilt with the waiting pull requests and without the culprit", async () => {
      const { origin, heads, train, fixture } = await held([12, 15]);
      await runLoop(fixture.dir);
      await expect
        .poll(() => branchHead(origin, 'train'), { timeout: 30_000 })
        .not.toBe(train);
      await expect
        .poll(() => contains(origin, heads[15] ?? '', 'refs/heads/train'), {
          timeout: 30_000,
        })
        .toBe(true);
      expect(contains(origin, heads[12] ?? '', 'refs/heads/train')).toBe(false);
    }, 90_000);

    /**
     * The culprit is held on culprit-12 with no pull request of its own, so its failed head isn't tested again, and it
     * stays named the culprit until it pushes: its agent's task still carries the failed run (#2580).
     */
    test("Under merge = train, a failed one-rider train's culprit is held off train without a fix train pull request, so its failed head isn't tested again, and stays the culprit", async () => {
      const { origin, heads, fixture } = await held([12, 15]);
      const loop = await runLoop(fixture.dir, { mod: true });
      await expect
        .poll(() => contains(origin, heads[15] ?? '', 'refs/heads/train'), {
          timeout: 30_000,
        })
        .toBe(true);
      const settled = loop.ticks();
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(settled + 4);
      const opened = loop
        .sent()
        .filter(
          request =>
            request.method === 'POST' &&
            pathOf(request) === '/pulls' &&
            bodyOf(request)?.head !== 'train',
        );
      expect(opened).toEqual([]);
      expect(loop.starts(12)).toBe(1);
      expect(await loop.prompt(12)).toContain('/actions/runs/7');
    }, 90_000);
  });

  /** What puts a held culprit back on a train. */
  describe('Releasing a held culprit', () => {
    /**
     * A culprit that failed only on flaky specs gets no commit from its agent, which writes only a comment. Main moving on
     * puts it back on a train, tested with the new main rather than at the head that failed (#1992). The train in flight
     * isn't rebuilt for it when main moves (#2462), so it rides the train after that one lands.
     */
    test('Under merge = train, a held culprit whose agent pushed nothing rides a later train once main gains a commit', async () => {
      const { origin, author, heads, fixture } = await held([12, 15]);
      await runLoop(fixture.dir);
      await expect
        .poll(() => branchHead(origin, 'culprit-12'), { timeout: 30_000 })
        .not.toBe('');
      await expect
        .poll(() => contains(origin, heads[15] ?? '', 'refs/heads/train'), {
          timeout: 30_000,
        })
        .toBe(true);
      fixture.mainHead(landOnMain_17(author));
      await expect
        .poll(() => branchHead(origin, 'culprit-12'), { timeout: 30_000 })
        .toBe('');
      expect(contains(origin, heads[12] ?? '', 'refs/heads/train')).toBe(false);
      // The train in flight lands, as GitHub lands it once its run passes.
      git(author, 'fetch', '-q', 'origin');
      git(
        author,
        'merge',
        '-q',
        '--no-ff',
        '-m',
        'Merge train',
        'origin/train',
      );
      git(author, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
      fixture.mainHead(git(author, 'rev-parse', 'HEAD'));
      await expect
        .poll(() => contains(origin, heads[12] ?? '', 'refs/heads/train'), {
          timeout: 30_000,
        })
        .toBe(true);
    }, 90_000);

    /**
     * The usual way out for a culprit: its agent pushes a fix. That push alone frees it, so the fix rides the next train
     * even on a quiet repo where main never moves (#2052). #12 rides alone: a second pull request would ride the train
     * built without #12, and #12 would wait for that one to land.
     */
    test('Under merge = train, a held culprit whose agent pushes a fix is released and rides the next train', async () => {
      const { origin, author, heads, fixture, list } = await held([12]);
      await runLoop(fixture.dir);
      await expect
        .poll(() => branchHead(origin, 'culprit-12'), { timeout: 30_000 })
        .not.toBe('');
      git(author, 'checkout', '-q', '-B', 'issue-12', heads[12] ?? '');
      const fixed = commit(author, 'fix-12.txt');
      pushPull(author, 12, fixed);
      list([feeder(12, fixed)]);
      await expect
        .poll(() => branchHead(origin, 'culprit-12'), { timeout: 30_000 })
        .toBe('');
      await expect
        .poll(() => contains(origin, fixed, 'refs/heads/train'), {
          timeout: 30_000,
        })
        .toBe(true);
    }, 90_000);
  });
});

/**
 * A train rebuilt with nothing to carry, as when its lone rider is held as the culprit on a quiet repo, holds nothing
 * beyond main. Whether GitHub closes a pull request whose head equals its base is unconfirmed, so tf must not rely on
 * it: an empty train pull request left open would sit with no tests, and the culprit's fix would wait on it (#2065).
 * Driven through `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/train-empty', () => {
  /**
   * With the culprit held and nothing else waiting, the train is rebuilt empty. Even if GitHub keeps that pull request
   * open, the culprit's fix rides a train once it is pushed, rather than waiting on one nothing tests.
   */
  test('Under merge = train, a held culprit whose fix is pushed on a quiet repo rides the next train even if GitHub keeps the empty train pull request open', async () => {
    const { origin, author, checkout, heads } = await repos_18([12]);
    const failed = buildBranch(author, 'train', [12], heads);
    const fixture = github([]);
    fixture.runs(failed, trainRun(7, failed, 'failure'));
    let sent: () => Sent[] = () => [];
    const closed = () =>
      sent().some(
        request =>
          request.method === 'PATCH' &&
          pathOf(request) === '/pulls/40' &&
          bodyOf(request).state === 'closed',
      );
    // #40 follows origin's train and stays open, even once train equals main, until tf closes it.
    let culprit = feeder(12, heads[12] ?? '');
    let last = '';
    const sync = () => {
      const train: Listed[] = closed()
        ? []
        : [
            {
              number: 40,
              ref: 'train',
              sha: branchHead(origin, 'train'),
              autoMerge: true,
            },
          ];
      const text = JSON.stringify([culprit, ...train]);
      if (text !== last) {
        last = text;
        fixture.listPulls([culprit, ...train]);
      }
    };
    sync();
    const loop = await runLoop_18(checkout, fixture.dir);
    ({ sent } = loop);
    const timer = setInterval(sync, 200);
    onTestFinished(() => clearInterval(timer));
    await expect
      .poll(() => contains(origin, 'refs/heads/train', 'refs/heads/main'), {
        timeout: 30_000,
      })
      .toBe(true);
    git(author, 'checkout', '-q', '-B', 'issue-12', heads[12] ?? '');
    const fixed = commit(author, 'fix-12.txt');
    pushPull(author, 12, fixed);
    culprit = feeder(12, fixed);
    sync();
    await expect
      .poll(() => contains(origin, fixed, 'refs/heads/train'), {
        timeout: 30_000,
      })
      .toBe(true);
  }, 90_000);
});

/**
 * Each train batch gets a pull request of its own (#3510). When tf rebuilt a failed train with the next batch it reused
 * the open pull request, so the failed batch's splits, named after that pull request, couldn't be told apart from the
 * batch riding next. Driven through `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/train-fresh-pull', () => {
  const closedTrain = (sent: Sent[]) =>
    sent.some(
      request =>
        request.method === 'PATCH' &&
        pathOf(request) === '/pulls/40' &&
        bodyOf(request).state === 'closed',
    );

  const openedTrain = (sent: Sent[]) =>
    sent.some(
      request =>
        request.method === 'POST' &&
        pathOf(request) === '/pulls' &&
        bodyOf(request).head === 'train',
    );

  /**
   * Train #40 carried #12 and failed, and #12 has since left it. tf rebuilds the train with #15, the next batch: it closes
   * #40 and opens a new train pull request, so a failure of the new batch splits under the new number.
   */
  test('Under merge = train, a failed train rebuilt with the next batch closes its old pull request and opens a new one', async () => {
    const { author, checkout, heads } = await repos_19([12, 15]);
    const train = buildBranch(author, 'train', [12], heads);
    const fixture = github([
      feeder(15, heads[15] ?? ''),
      { number: 40, ref: 'train', sha: train, autoMerge: true },
    ]);
    fixture.runs(train, trainRun(900, train, 'failure'));
    const loop = await runLoop_19(checkout, fixture.dir);
    await expect
      .poll(() => closedTrain(loop.sent()) && openedTrain(loop.sent()), {
        timeout: 30_000,
      })
      .toBe(true);
  }, 90_000);
});

/**
 * Each kind of train gets a branch and a pull request title that say what it is (#2580). Before, every train but the
 * regular one was `train-fix-<N>`, so a name with "fix" in it showed on the system tab when nothing had failed. Driven
 * through `tf run` and `tf fork` against a local origin and fixture GitHub (#2370). The file's tests share one loop,
 * reset between them (#3677).
 */
describe('merging/train/train-names', () => {
  const { repos, runLoop } = sharedLoop();

  // Every branch on origin but main, the regular train and the pull requests' own.
  const trainBranches = (origin: string) =>
    git(origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/')
      .split('\n')
      .filter(
        branch =>
          branch !== '' &&
          branch !== 'main' &&
          branch !== 'train' &&
          !branch.startsWith('issue-'),
      )
      .toSorted();

  // The head and title of each pull request tf opened.
  const opened = (sent: Sent[]) =>
    sent.flatMap(request =>
      request.method === 'POST' && pathOf(request) === '/pulls'
        ? [[bodyOf(request).head, bodyOf(request).title]]
        : [],
    );

  /** The names tf gives each kind of train it starts (#2580). */
  describe('Under merge = train, a train is named by what it is', () => {
    /**
     * The two halves of a failed train are named after the train's pull request, so each points at the run that failed.
     */
    test('A failed train #40 of two pull requests splits into split-40-a and split-40-b, titled as halves of #40', async () => {
      const { origin, author, heads } = await repos([12, 15]);
      const train = buildBranch(author, 'train', [12, 15], heads);
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        feeder(15, heads[15] ?? ''),
        { number: 40, ref: 'train', sha: train, autoMerge: true },
      ]);
      fixture.runs(train, trainRun(900, train, 'failure'));
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => opened(loop.sent()), { timeout: 30_000 })
        .toEqual([
          ['split-40-a', 'Split of #40, half a'],
          ['split-40-b', 'Split of #40, half b'],
        ]);
      expect(trainBranches(origin)).toEqual(['split-40-a', 'split-40-b']);
      expect(contains(origin, heads[12] ?? '', 'refs/heads/split-40-a')).toBe(
        true,
      );
      expect(contains(origin, heads[15] ?? '', 'refs/heads/split-40-b')).toBe(
        true,
      );
    }, 90_000);

    /** A half that fails and splits again adds a letter, so the name still points at the train that failed first. */
    test('A failed half split-40-a of two pull requests splits into split-40-aa and split-40-ab', async () => {
      const { origin, author, heads } = await repos([12, 15, 18]);
      const half = buildBranch(author, 'split-40-a', [12, 15], heads);
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        feeder(15, heads[15] ?? ''),
        feeder(18, heads[18] ?? ''),
        { number: 41, ref: 'split-40-a', sha: half, autoMerge: true },
      ]);
      fixture.runs(half, trainRun(900, half, 'failure'));
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => opened(loop.sent()), { timeout: 30_000 })
        .toEqual([
          ['split-40-aa', 'Split of #40, half aa'],
          ['split-40-ab', 'Split of #40, half ab'],
        ]);
      await expect
        .poll(() => trainBranches(origin), { timeout: 30_000 })
        .toEqual(['split-40-aa', 'split-40-ab']);
    }, 90_000);

    /** A failed train's lone pull request is held at the head that failed on `culprit-<N>`, with no pull request (#1961). */
    test('A failed train of one pull request #12 holds it on culprit-12 and opens no pull request', async () => {
      const { origin, author, heads } = await repos([12]);
      const train = buildBranch(author, 'train', [12], heads);
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        { number: 40, ref: 'train', sha: train, autoMerge: true },
      ]);
      fixture.runs(train, trainRun(900, train, 'failure'));
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => trainBranches(origin), { timeout: 30_000 })
        .toEqual(['culprit-12']);
      expect(git(origin, 'rev-parse', 'refs/heads/culprit-12')).toBe(train);
      expect(opened(loop.sent())).toEqual([]);
    }, 90_000);
  });
});

/**
 * A train head gets one test run, the "Train tests" run on its pull request, and tf reads that run (#1978). Driven
 * through `tf run` against a local origin and fixture GitHub (#2370). The file's tests share one loop, reset between
 * them (#3677).
 */
describe('merging/train/train-one-run', () => {
  const { repos, runLoop } = sharedLoop({ refresh: 500 });

  /** tf opens the train's pull request and dispatches no tests.yml run of its own. */
  test('Building a train dispatches no tests.yml run: its pull request runs "Train tests"', async () => {
    const { heads } = await repos([12, 15]);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
    ]);
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(
        () =>
          loop
            .sent()
            .some(
              request =>
                request.method === 'POST' && pathOf(request) === '/pulls',
            ),
        { timeout: 30_000 },
      )
      .toBe(true);
    // Two more train ticks after the one that opened the pull request, so a dispatch on its run's read would have gone out.
    const seen = loop.ticks();
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(seen + 2);
    expect(
      loop
        .sent()
        .filter(request => pathOf(request).endsWith('/dispatches'))
        .map(pathOf),
    ).toEqual([]);
  }, 90_000);

  /** tf judges a train by its "Train tests" run alone, so a passing tests.yml run on the same head doesn't land it. */
  test('A train whose "Train tests" run failed splits, though a tests.yml run on its head passed', async () => {
    const { origin, author, heads } = await repos([12, 15]);
    const train = buildBranch(author, 'train', [12, 15], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      { number: 40, ref: 'train', sha: train, autoMerge: true },
    ]);
    fixture.runs(train, trainRun(902, train, 'failure'));
    fixture.write(`actions/workflows/tests.yml/runs?head_sha=${train}.json`, {
      total_count: 1,
      workflow_runs: [
        { ...trainRun(901, train, 'success'), display_title: 'Tests' },
      ],
    });
    await runLoop(fixture.dir);
    await expect
      .poll(() => fixTrains_21(origin), { timeout: 30_000 })
      .toEqual(['split-40-a', 'split-40-b']);
  }, 90_000);
});

/**
 * Under merge = "train", tf's loop runs the train machine, so a tick builds the train and opens its pull request
 * (#1818). Driven through `tf run` against a local origin and fixture GitHub (#2370). The file's tests share one loop,
 * reset between them (#3677).
 */
describe('merging/train/train-tick', () => {
  const { repos, runLoop } = sharedLoop();

  /**
   * The train is main plus one merge commit per open pull request, so it tests the batch exactly as it would land. Its
   * own pull request gets auto-merge, since a green train is the only thing that moves main.
   */
  test('Under merge = train, a tick with two open pull requests builds train from main with both heads and opens its pull request with auto-merge on', async () => {
    const { origin, main, heads } = await repos([12, 15]);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
    ]);
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(
        () =>
          loop
            .sent()
            .some(request => mutation(request, 'enablePullRequestAutoMerge')),
        { timeout: 30_000 },
      )
      .toBe(true);
    const train = branchHead(origin, 'train');
    expect(train).not.toBe('');
    for (const head of [heads[12], heads[15]]) {
      expect(contains(origin, head ?? '', train)).toBe(true);
    }
    const merges = git(
      origin,
      'rev-list',
      '--first-parent',
      '--merges',
      train,
    ).split('\n');
    expect(merges).toHaveLength(2);
    expect(
      merges.map(merge => git(origin, 'rev-parse', `${merge}^2`)).toSorted(),
    ).toEqual([heads[12], heads[15]].toSorted());
    expect(
      git(origin, 'rev-list', '--first-parent', '--max-parents=1', train),
    ).toBe(main);
    const opened = loop
      .sent()
      .find(
        request => request.method === 'POST' && pathOf(request) === '/pulls',
      );
    expect(opened && bodyOf(opened)).toMatchObject({
      head: 'train',
      base: 'main',
    });
    const autoMerge = loop
      .sent()
      .find(request => mutation(request, 'enablePullRequestAutoMerge'));
    expect(
      autoMerge && mutation(autoMerge, 'enablePullRequestAutoMerge'),
    ).toEqual({ pullRequestId: 'PR_50', mergeMethod: 'MERGE' });
  }, 90_000);
});

/**
 * Trains when something breaks (#2379): a build git can't finish, a `train` branch or pull request removed by hand,
 * GitHub failing or stalling mid-tick, and tf restarting while a train tests. Each spec starts tf on a repo whose
 * origin is a local bare repo and watches only what tf pushes there, what it sends GitHub, and what its pane shows.
 */
describe('merging/trains/breakage', () => {
  // The origin's update hook logs each ref a push changes, in order, and refuses the ref named in `locked`, as a
  // server-side rule would.
  const watchPushes = (origin: string) => {
    const log = path.join(origin, 'pushes.log');
    const locked = path.join(origin, 'locked');
    const hook = path.join(origin, 'hooks', 'update');
    writeFileSync(
      hook,
      [
        '#!/bin/sh',
        `if [ -f '${locked}' ] && [ "$1" = "$(cat '${locked}')" ]; then echo "$1 is locked" >&2; exit 1; fi`,
        `echo "$1 $3" >> '${log}'`,
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    return {
      pushes: () =>
        existsSync(log)
          ? readFileSync(log, 'utf8')
              .trim()
              .split('\n')
              .map(line => line.split(' ')[0]?.replace('refs/heads/', '') ?? '')
          : [],
      lock: (ref: string) => writeFileSync(locked, ref),
      unlock: () => rmSync(locked, { force: true }),
    };
  };

  const runsPath = (sha: string) =>
    `repos/${repo_23}/actions/workflows/train-tests.yml/runs?head_sha=${sha}`;

  const runsOf = (
    sha: string,
    status: 'in_progress' | 'completed',
    conclusion: 'failure' | null = null,
  ) => ({
    total_count: 1,
    workflow_runs: [
      {
        id: 7,
        status,
        conclusion,
        head_sha: sha,
        head_branch: 'train',
        display_title: 'Train',
        html_url: `https://github.com/${repo_23}/actions/runs/7`,
        created_at: '2099-01-01T01:00:00Z',
        run_started_at: '2099-01-01T01:00:00Z',
        updated_at: '2099-01-01T01:00:00Z',
      },
    ],
  });

  // How many reads tf has sent GitHub of `fixturePath`: its path, and each of its query params among the request's.
  const reads = (log: string, fixturePath: string) => {
    const [want = '', query = ''] = fixturePath.split('?');
    const params = [...new URLSearchParams(query)];
    return requestLog(log).filter(({ method, url }) => {
      const { pathname, searchParams } = new URL(url);
      return (
        method === 'GET' &&
        pathname === `/${want}` &&
        params.every(([key, value]) => searchParams.get(key) === value)
      );
    }).length;
  };

  const waitForReads = (log: string, prefix: string, count: number) =>
    vi.waitFor(
      () => {
        const seen = reads(log, prefix);
        if (seen < count) {
          throw new Error(`${seen} of ${count} reads of ${prefix}`);
        }
      },
      { timeout: 15_000, interval: 100 },
    );

  const trainOpened = (log: string) =>
    opened_23(log).filter(({ head }) => head === 'train');

  // Train's merges since main: their first parent on main, and the heads merged in.
  const ridersOf = (origin: string, main: string, train: string) => {
    const merges = git_23(
      origin,
      'rev-list',
      '--first-parent',
      '--merges',
      `${main}..${train}`,
    )
      .split('\n')
      .filter(Boolean);
    return merges
      .map(merge => git_23(origin, 'rev-parse', `${merge}^2`))
      .toSorted();
  };

  /** A build that git can't finish, for a reason other than a conflict, fails loudly and leaves no wrong train (#1905, #2379). */
  describe('A train build git cannot finish', () => {
    /**
     * A merge commit git refuses to write, here because the signer fails, used to leave every pull request out and push
     * main's head as the train (#1905). tf must push nothing, open nothing, say why in its pane, and build the train once
     * git can sign again.
     */
    test('A merge that fails without a conflict pushes no train, opens no pull request, shows the error, and builds once it merges', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      const { pushes } = watchPushes(origin);
      git_23(cwd, 'config', 'commit.gpgsign', 'true');
      git_23(cwd, 'config', 'gpg.format', 'openpgp');
      git_23(cwd, 'config', 'gpg.program', 'false');
      const requests = await wiremockRequests();
      const { term } = await startTf(terminal, {
        fixture: fixture_23(heads),
        log: requests.log,
        cwd,
        env: env_23,
      });

      await expectTerminal(
        term.getByText(/tf: train: .*git merge/),
      ).toBeVisible({ timeout: 15_000 });
      expect(pushes()).not.toContain('train');
      expect(trainOpened(requests.log)).toEqual([]);

      git_23(cwd, 'config', 'commit.gpgsign', 'false');
      const train = await pushed_23(origin, 'train');
      expect(ridersOf(origin, main, train)).toEqual([heads.get(12)]);
      await vi.waitFor(
        () => expect(trainOpened(requests.log)).not.toEqual([]),
        { timeout: 15_000 },
      );
    }, 45_000);

    /**
     * The origin can refuse the push of `train`, as a server-side rule does. tf must then open no train pull request,
     * since it would test nothing tf built, show the refusal in its pane, and push and open the train once it's allowed.
     */
    test('A refused push of train opens no pull request, shows the error, and the train lands on origin once pushes are allowed', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const { pushes, lock, unlock } = watchPushes(origin);
      lock('refs/heads/train');
      const requests = await wiremockRequests();
      const { term } = await startTf(terminal, {
        fixture: fixture_23(heads),
        log: requests.log,
        cwd,
        env: env_23,
      });

      await expectTerminal(term.getByText(/tf: train: .*git push/)).toBeVisible(
        { timeout: 15_000 },
      );
      expect(branch_23(origin, 'train')).toBe('');
      expect(trainOpened(requests.log)).toEqual([]);

      unlock();
      const train = await pushed_23(origin, 'train');
      expect(pushes()).toContain('train');
      expect(ridersOf(origin, main, train)).toEqual(
        [...heads.values()].toSorted(),
      );
      await vi.waitFor(
        () => expect(trainOpened(requests.log)).not.toEqual([]),
        { timeout: 15_000 },
      );
    }, 45_000);
  });

  /** A train branch or train pull request removed by hand: tf starts over from main, as nothing is stored (#2379). */
  describe('A train removed by hand', () => {
    /**
     * Deleting `train` while its pull request is open closes that pull request on GitHub. The heads it carried are still
     * open, so tf must build a new train from main with them and open a new pull request, not wait on the gone one.
     */
    test('With train deleted and its pull request closed mid-run, it builds a new train from main and opens a new pull request', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      const requests = await wiremockRequests();
      await startTf(terminal, {
        fixture: fixture_23(heads, {
          train,
          runs: { [train]: { status: 'in_progress' } },
        }),
        log: requests.log,
        cwd,
        env: env_23,
      });
      await waitForReads(requests.log, runsPath(train), 2);
      expect(trainOpened(requests.log)).toEqual([]);

      git_23(origin, 'update-ref', '-d', 'refs/heads/train');
      wiremockEnv(fixture_23(heads), requests.log);

      const rebuilt = await pushed_23(origin, 'train');
      expect(ridersOf(origin, main, rebuilt)).toEqual(
        [...heads.values()].toSorted(),
      );
      await vi.waitFor(
        () =>
          expect(trainOpened(requests.log)).toContainEqual(
            expect.objectContaining({ head: 'train', base: 'main' }),
          ),
        {
          timeout: 15_000,
        },
      );
    }, 45_000);

    /**
     * Closing the train pull request by hand leaves `train` on origin, built on an older main. tf must not take that
     * branch as a train: it builds a new one on the current main and opens a new pull request for it.
     */
    test('With the train pull request closed and train left behind, it builds a new train on the current main and opens a pull request', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const stale = pushTrain(cwd, main, heads);
      const current = moveMain(cwd);
      const requests = await wiremockRequests();
      await startTf(terminal, {
        fixture: fixture_23(heads),
        log: requests.log,
        cwd,
        env: env_23,
      });

      const rebuilt = await pushed_23(
        origin,
        'train',
        head => head !== stale && contains_23(origin, current, head),
      );
      expect(ridersOf(origin, current, rebuilt)).toEqual(
        [...heads.values()].toSorted(),
      );
      await vi.waitFor(
        () =>
          expect(trainOpened(requests.log)).toContainEqual(
            expect.objectContaining({ head: 'train', base: 'main' }),
          ),
        {
          timeout: 15_000,
        },
      );
    }, 45_000);
  });

  /**
   * GitHub failing or stalling in the middle of a tick (#2379): an error is not an answer, so tf must not split or
   * build on it, and must act on what GitHub says once it answers again.
   */
  describe('GitHub failing mid-tick', () => {
    /**
     * A failed train of two pull requests must split into two fix trains. If tf read a 500 on the open pull request
     * list as "no train", it would rebuild `train` first. So the first thing tf pushes must be a half, `split-40-a` or
     * `split-40-b`.
     */
    test('With the open pull request list answering 500 twice, it splits the failed train once GitHub answers, pushing no train first', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      const { pushes } = watchPushes(origin);
      const pulls = [
        ...[...heads].map(([number, sha]) =>
          listed_23(number, `issue-${number}`, sha),
        ),
        listed_23(TRAIN_PR, 'train', train, true),
      ];
      const list = `repos/${repo_23}/pulls?state=open`;
      const requests = await wiremockRequests();
      await startTf(terminal, {
        fixture: fixture_23(heads, {
          train,
          failed: '2099-01-01T01:00:00Z',
          files: {
            [`${list}@1.500.json`]: { message: 'Server Error' },
            [`${list}@2.500.json`]: { message: 'Server Error' },
            [`${list}@3.json`]: pulls,
          },
        }),
        log: requests.log,
        cwd,
        env: env_23,
      });

      await pushed_23(origin, 'split-40-a');
      await pushed_23(origin, 'split-40-b');
      expect(pushes()[0]).toMatch(/^split-40-/);
      expect(reads(requests.log, list)).toBeGreaterThanOrEqual(3);
      expect(trainOpened(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * A rate limit on the read of the train's run says nothing about the run. Read as a cancelled run, it would rebuild
     * `train`. tf must wait out the limit, then split the failed train, pushing fix trains first.
     */
    test('With the train run read rate limited twice, it waits and splits the failed train once GitHub answers, pushing no train first', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      const { pushes } = watchPushes(origin);
      const reset = String(Math.ceil(Date.now() / 1000) + 4);
      const limited = {
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': reset,
      };
      const runs = runsPath(train);
      const requests = await wiremockRequests();
      await startTf(terminal, {
        fixture: fixture_23(heads, {
          train,
          files: {
            [`${runs}@1.403.json`]: { message: 'API rate limit exceeded' },
            [`${runs}@1.403.headers.json`]: limited,
            [`${runs}@2.403.json`]: { message: 'API rate limit exceeded' },
            [`${runs}@2.403.headers.json`]: limited,
            [`${runs}@3.json`]: runsOf(train, 'completed', 'failure'),
          },
        }),
        log: requests.log,
        cwd,
        env: env_23,
      });

      await pushed_23(origin, 'split-40-a');
      await pushed_23(origin, 'split-40-b');
      expect(pushes()[0]).toMatch(/^split-40-/);
      expect(reads(requests.log, runs)).toBeGreaterThanOrEqual(3);
      expect(trainOpened(requests.log)).toEqual([]);
    }, 45_000);
  });
});

/**
 * What tf does with the culprit of a failed train, seen from outside (#2379): which agent it starts and with what task,
 * and what it pushes to the repo's origin and sends GitHub. the spec reads from `tf run`'s output each agent start
 * it asks of its mod, and from `tf prompt` the task it carries. A failed train of one pull request names that one the culprit and sends
 * it back to its agent with the failed run (#1805, #1856). When a split train passes in one half and fails in the other,
 * the passing half is left to land and only the failing one is named. A held culprit is never tested again on the head
 * that failed, and rides again once main moves on (#1961, #1992).
 */
describe('merging/trains/culprit', () => {
  type Loop = Awaited<ReturnType<typeof runTf>>;
  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  // The agents `tf run` asked its mod to start, by name, and the task `tf prompt` gives one.
  const names = (agents: Loop) => [
    ...new Set(
      agents
        .requests()
        .flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])),
    ),
  ];

  const at = `repos/${repo_24}`;

  // Each pull request's branch on origin, so tf can make its agent's worktree on it.
  const pushBranches = (cwd: string, heads: Map<number, string>) => {
    for (const [pull, head] of heads) {
      git_24(
        cwd,
        'push',
        '-q',
        '--force',
        'origin',
        `${head}:refs/heads/issue-${pull}`,
      );
    }
  };

  // What tf's other machines and an agent's task read of each pull request: its own read, its head commit's date, and
  // empty issue lists.
  const pullFiles = (heads: Map<number, string>) => ({
    [`${at}/issues.json`]: [],
    [`${at}/issues/comments.json`]: [],
    [`${at}/actions/workflows/tests.yml/runs.json`]: {
      total_count: 0,
      workflow_runs: [],
    },
    ...Object.fromEntries(
      [...heads].flatMap(([number, sha]) => [
        [
          `${at}/commits/${sha}.json`,
          { sha, commit: { committer: { date: '2026-12-01T00:00:00Z' } } },
        ],
        [
          `${at}/pulls/${number}.json`,
          {
            ...listed_24(number, `issue-${number}`, sha),
            mergeable: true,
            mergeable_state: 'clean',
          },
        ],
      ]),
    ),
  });

  const SPEC = 'tests/specs/widget.test.ts';
  const FAILING_TEST = `${SPEC} > It renders the widget`;
  const FAILURE = 'AssertionError: expected 1 to be 2';

  // A failed run's one failed job, its log and its annotation, as GitHub lists them.
  const failedJobFiles = (run: number, message: string[] = [FAILURE]) => {
    const job = run * 10;
    return {
      [`${at}/actions/runs/${run}/jobs.json`]: {
        total_count: 1,
        jobs: [
          {
            id: job,
            name: 'Train tests',
            status: 'completed',
            conclusion: 'failure',
            started_at: '2099-01-01T00:50:00Z',
            completed_at: '2099-01-01T01:00:00Z',
            steps: [
              {
                name: 'Set up job',
                status: 'completed',
                conclusion: 'success',
                number: 1,
              },
              {
                name: 'Run tests',
                status: 'completed',
                conclusion: 'failure',
                number: 2,
              },
            ],
          },
        ],
      },
      [`${at}/actions/jobs/${job}/logs.json`]: [
        '##[group]Run tests',
        `FAIL  ${FAILING_TEST}`,
        ...message,
        `❯ ${SPEC}:12:5`,
      ].join('\n'),
      [`${at}/check-runs/${job}/annotations.json`]: [
        { message: 'Process completed with exit code 1.' },
      ],
    };
  };

  // How many requests in the log match, as a count of ticks gone by.
  const count = (log: string, match: (url: URL, method: string) => boolean) =>
    requestLog(log).filter(({ url, method }) => match(new URL(url), method))
      .length;

  // Resolves once tf has sent `more` further matching requests, so a spec knows the loop ticked on.
  const ticked = async (
    log: string,
    match: (url: URL, method: string) => boolean,
    more = 4,
  ) => {
    const before = count(log, match);
    await vi.waitFor(
      () => {
        if (count(log, match) < before + more) {
          throw new Error(
            `tf sent ${count(log, match) - before} of ${more} more requests`,
          );
        }
      },
      { timeout: 15_000, interval: 100 },
    );
  };

  const openList = (url: URL, method: string) =>
    method === 'GET' && url.pathname === `/${at}/pulls`;

  // Another train lands on main, pushed from a clone of the spec's own, so tf's checkout is left alone.
  const landOnMain = (origin: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-culprit-main-'));
    git_24(dir, 'clone', '-q', origin, 'clone');
    const clone = path.join(dir, 'clone');
    writeFileSync(path.join(clone, 'landed.txt'), 'landed\n');
    git_24(clone, 'add', 'landed.txt');
    git_24(clone, 'commit', '-q', '-m', 'Another train landed');
    git_24(clone, 'push', '-q', 'origin', 'HEAD:main');
    return git_24(clone, 'rev-parse', 'HEAD');
  };

  /** The culprit of a failed train, from naming it to its agent's task and its ride on a later train (#2379). */
  describe('A failed train names its culprit and sends it back to its agent', () => {
    /**
     * #12 failed a train alone, so tf holds it on `culprit-12` at the head that failed (#2580). Its agent found only
     * flaky specs and pushed nothing. tf must not test that head again: no pull request opens for the hold and the branch
     * stays put, tick after tick (#1961). Once another train lands on main, the hold is released and #12 rides a new train built on
     * the newer main, tested there rather than at the head that failed (#1992).
     */
    test('It never tests a held culprit again on the head that failed, and lets it ride once main moves on', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      const head12 = heads.get(12) ?? '';
      const train = pushTrain(cwd, main, heads);
      pushBranches(cwd, heads);
      const { log } = await wiremockRequests();
      const failedRun: Record<string, RunOn> = {
        [train]: { status: 'completed', conclusion: 'failure', id: 7 },
      };
      const files = { ...pullFiles(heads), ...failedJobFiles(7) };
      const agents = await runTf({
        fixture: fixture_24(heads, {
          train,
          failed: '2099-01-01T01:00:00Z',
          files,
        }),
        log,
        cwd,
        env: { ...env_24, ...EVERY, GH_TOKEN: 'gho_culprit_held' },
      });

      expect(await pushed_24(origin, 'culprit-12')).toBe(train);
      // With #12 held, the failed train has nothing left on it, so tf closes its pull request.
      await vi.waitFor(() => expect(closedPulls(log)).toContain(TRAIN_PR), {
        timeout: 15_000,
        interval: 100,
      });
      await vi.waitFor(() => expect(names(agents)).toEqual(['pr #12']), {
        timeout: 20_000,
        interval: 200,
      });
      wiremockEnv(fixture_24(heads, { runs: failedRun, files }), log);
      await ticked(log, openList, 6);
      expect(branch_24(origin, 'culprit-12')).toBe(train);
      expect(opened_24(log)).toEqual([]);
      expect(contains_24(origin, head12, branch_24(origin, 'train'))).toBe(
        false,
      );
      await vi.waitFor(() => expect(names(agents)).toEqual(['pr #12']), {
        timeout: 15_000,
        interval: 100,
      });

      const landed = landOnMain(origin);
      await vi.waitFor(() => expect(branch_24(origin, 'culprit-12')).toBe(''), {
        timeout: 15_000,
        interval: 100,
      });
      await pushed_24(
        origin,
        'train',
        head =>
          contains_24(origin, landed, head) &&
          contains_24(origin, head12, head),
      );
      await vi.waitFor(
        () =>
          expect(opened_24(log)).toContainEqual(
            expect.objectContaining({ head: 'train', base: 'main' }),
          ),
        { timeout: 15_000 },
      );
      expect(opened_24(log).map(({ head }) => head)).not.toContain(
        'culprit-12',
      );
    }, 60_000);
  });
});

/**
 * Feeders that go wrong, from outside (#2379): a pull request GitHub marks as conflicting, two pull requests that
 * conflict with each other, and a pull request pushed or closed while its train is out. Each spec starts tf with
 * `merge = "train"` and watches only what it pushes to the repo's origin and what it sends GitHub (#2376, #2367).
 */
describe('merging/trains/feeders', () => {
  const headOf = (heads: Map<number, string>, pull: number) =>
    heads.get(pull) ?? '';

  /**
   * A feeder GitHub marks as conflicting with main is not a candidate: its own agent resolves the conflict first, so the
   * train goes without it (#1799).
   */
  describe('A feeder that conflicts with main', () => {
    /** With another feeder open, tf builds the train from that one alone and never names the conflicting one (#2379, #1799). */
    test('It leaves a feeder GitHub marks as conflicting off the train it builds', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_25(heads, { conflicting: [15] }),
        log: requests.log,
        cwd,
        env: env_25,
      });

      const train = await pushed_25(origin, 'train');
      expect([
        contains_25(origin, main, train),
        contains_25(origin, headOf(heads, 12), train),
        contains_25(origin, headOf(heads, 15), train),
      ]).toEqual([true, true, false]);
      await vi.waitFor(
        () =>
          expect(opened_25(requests.log).map(({ head }) => head)).toContain(
            'train',
          ),
        { timeout: 15_000 },
      );
      const [body] = opened_25(requests.log).map(pull => pull.body ?? '');
      expect(body).toContain(`#12 at ${headOf(heads, 12)}`);
      expect(body).not.toContain('#15');
    }, 45_000);
  });

  /**
   * Two feeders that each merge onto main but not onto each other: the build merges the first, aborts the second and
   * lists it as left out in the train pull request's body, so the next tick knows not to rebuild for it (#2053).
   */
  describe('A feeder that conflicts with another feeder', () => {
    /** The lower pull request rides; the other is aborted, left off `train` and listed under "Left out" (#2379, #2053). */
    test('It merges the first of two clashing feeders and lists the second as left out in the train body', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15], {
        clash: [12, 15],
      });
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_25(heads),
        log: requests.log,
        cwd,
        env: env_25,
      });

      const train = await pushed_25(origin, 'train');
      expect([
        contains_25(origin, main, train),
        contains_25(origin, headOf(heads, 12), train),
        contains_25(origin, headOf(heads, 15), train),
      ]).toEqual([true, true, false]);
      await vi.waitFor(
        () =>
          expect(opened_25(requests.log).map(({ head }) => head)).toContain(
            'train',
          ),
        { timeout: 15_000 },
      );
      const [body = ''] = opened_25(requests.log).map(pull => pull.body ?? '');
      const leftOut = body.indexOf("Left out, as they don't merge cleanly:");
      expect(leftOut).toBeGreaterThan(-1);
      expect(body.slice(0, leftOut)).toContain(`#12 at ${headOf(heads, 12)}`);
      expect(body.slice(leftOut)).toContain(`#15 at ${headOf(heads, 15)}`);
    }, 45_000);
  });

  /**
   * A rider that gets a new commit while its train is out. While the train's run is in flight, `train` is not touched
   * (#1799). Once a train of several riders has failed, the push doesn't rebuild it: the other riders still split, and
   * the train is rebuilt once every rider has left (#1975).
   */
  describe('A feeder pushed mid-train', () => {
    /**
     * Of a failed train of three, #15 pushes. #12 and #18 still split onto `split-40-a` and `split-40-b`, and no train
     * carries #15. Only then is `train` rebuilt from main with #15's new head alone (#2379, #1975).
     */
    test('It still splits the other riders of a failed train when one pushes, then rebuilds with the pushed one', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15, 18]);
      const train = pushTrain(cwd, main, heads);
      const moved = commitOn(
        cwd,
        headOf(heads, 15),
        'refs/pull/15/head',
        'pr-15.txt',
        '15 again\n',
      );
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_25(new Map(heads).set(15, moved), {
          train,
          failed: '2099-01-01T01:00:00Z',
        }),
        log: requests.log,
        cwd,
        env: env_25,
      });

      const twelve = await pushed_25(origin, 'split-40-a');
      const eighteen = await pushed_25(origin, 'split-40-b');
      expect([
        contains_25(origin, headOf(heads, 12), twelve),
        contains_25(origin, headOf(heads, 15), twelve),
        contains_25(origin, headOf(heads, 18), twelve),
      ]).toEqual([true, false, false]);
      expect([
        contains_25(origin, headOf(heads, 18), eighteen),
        contains_25(origin, headOf(heads, 15), eighteen),
        contains_25(origin, headOf(heads, 12), eighteen),
      ]).toEqual([true, false, false]);

      const rebuilt = await pushed_25(origin, 'train', head => head !== train);
      expect([
        contains_25(origin, main, rebuilt),
        contains_25(origin, moved, rebuilt),
        contains_25(origin, headOf(heads, 12), rebuilt),
        contains_25(origin, headOf(heads, 18), rebuilt),
      ]).toEqual([true, true, false, false]);
      expect(otherTrains(origin)).toEqual(['split-40-a', 'split-40-b']);
    }, 45_000);
  });

  /**
   * A rider closed while its failed train waits. The closed one goes on no fix train; the open riders split, and the
   * train is rebuilt once every rider has left (#1975).
   */
  describe('A feeder closed mid-train', () => {
    /**
     * Of a failed train of #12, #15 and #18, #15 closes. #12 and #18 split onto `split-40-a` and `split-40-b` without it,
     * no train holds #15, and `train` is then rebuilt from main with only #21, which waited off it (#2379, #1975).
     */
    test('It splits a failed train without its closed rider and rebuilds once every rider has left', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15, 18, 21]);
      const riding = new Map([...heads].filter(([pull]) => pull !== 21));
      const train = pushTrain(cwd, main, riding);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_25(heads, {
          train,
          failed: '2099-01-01T01:00:00Z',
          closed: [15],
        }),
        log: requests.log,
        cwd,
        env: env_25,
      });

      const twelve = await pushed_25(origin, 'split-40-a');
      const eighteen = await pushed_25(origin, 'split-40-b');
      expect([
        contains_25(origin, headOf(heads, 12), twelve),
        contains_25(origin, headOf(heads, 15), twelve),
        contains_25(origin, headOf(heads, 18), twelve),
      ]).toEqual([true, false, false]);
      expect([
        contains_25(origin, headOf(heads, 18), eighteen),
        contains_25(origin, headOf(heads, 15), eighteen),
        contains_25(origin, headOf(heads, 12), eighteen),
      ]).toEqual([true, false, false]);

      const rebuilt = await pushed_25(origin, 'train', head => head !== train);
      expect(
        [main, ...[21, 12, 15, 18].map(pull => headOf(heads, pull))].map(sha =>
          contains_25(origin, sha, rebuilt),
        ),
      ).toEqual([true, true, false, false, false]);
      expect(otherTrains(origin)).toEqual(['split-40-a', 'split-40-b']);
    }, 45_000);
  });
});

/**
 * A pull request that keeps conflicting with main, from outside (#2844). One that touches paths many others add to,
 * such as a move of a folder, conflicts again each time a train lands one of them, so it can wait forever. Once its
 * agent has merged main in and it conflicts again, newer pull requests that would conflict with it wait for it. The
 * spec watches only what tf pushes to the repo's origin and what it sends GitHub (#2367).
 */
describe('merging/trains/keeps-conflicting', () => {
  const headOf = (heads: Map<number, string>, pull: number) =>
    heads.get(pull) ?? '';

  /**
   * #12 has merged main in once and conflicts with main again. Newer #15 changes the same file, newer #18 another.
   * The train goes with #18 alone: #15 waits for #12 instead of landing first and making #12 conflict once more.
   */
  describe('A pull request that keeps conflicting with main', () => {
    /** A newer pull request that would conflict with it stays off the train, and one that wouldn't rides (#2844). */
    test('It holds a newer clashing pull request off the train while an older one that merged main in conflicts', async ({
      terminal,
    }) => {
      const { cwd, origin, heads } = await trainRepo([12], { clash: [12] });
      const between = moveMain(cwd);
      git_26(cwd, 'checkout', '-q', '--detach', headOf(heads, 12));
      git_26(
        cwd,
        'merge',
        '-q',
        '--no-ff',
        '-m',
        'Merge main into issue-12',
        between,
      );
      git_26(cwd, 'push', '-q', '--force', 'origin', 'HEAD:refs/pull/12/head');
      heads.set(12, git_26(cwd, 'rev-parse', 'HEAD'));
      git_26(cwd, 'checkout', '-q', 'main');
      const main = moveMain(cwd, 'clash.txt', 'main\n');
      heads.set(
        15,
        commitOn(cwd, main, 'refs/pull/15/head', 'clash.txt', '15\n'),
      );
      heads.set(
        18,
        commitOn(cwd, main, 'refs/pull/18/head', 'pr-18.txt', '18\n'),
      );
      const requests = await wiremockRequests();
      await startTf(terminal, {
        fixture: fixture_26(heads, { conflicting: [12] }),
        log: requests.log,
        cwd,
        env: env_26,
      });

      const train = await pushed_26(origin, 'train');
      expect(
        [main, ...[18, 15, 12].map(pull => headOf(heads, pull))].map(sha =>
          contains_26(origin, sha, train),
        ),
      ).toEqual([true, true, false, false]);
      await vi.waitFor(
        () =>
          expect(opened_26(requests.log).map(({ head }) => head)).toContain(
            'train',
          ),
        { timeout: 15_000 },
      );
      const [body = ''] = opened_26(requests.log).map(pull => pull.body ?? '');
      expect(body).not.toContain('#15');
    }, 45_000);
  });
});

/**
 * Main moving under trains, from outside (#2379). Main moves whenever a train or fix train lands, often while other
 * trains are still testing. These specs check that tf never cuts a run short when that happens, that main moving alone
 * rebuilds nothing, that a train GitHub marks as conflicting is rebuilt once its run has ended (#2462), and that pull requests waiting behind a train in flight start a train
 * of their own once one has waited over 30 minutes (#2217, #2618). They watch only what tf pushes to the origin and sends GitHub (#2367).
 */
describe('merging/trains/main-moves', () => {
  // How many times tf has asked GitHub for the run on `sha`: once per train tick for each open train at that head.
  const asked = (log: string, sha: string) =>
    requestLog(log).filter(({ url }) => url.includes(`head_sha=${sha}`)).length;

  // Resolves once tf has run a few more ticks that read the run on `sha`.
  const ticked = async (log: string, sha: string, more = 3) => {
    const from = asked(log, sha);
    await vi.waitFor(
      () => {
        if (asked(log, sha) < from + more) {
          throw new Error(`tf has not ticked ${more} more times on ${sha}`);
        }
      },
      { timeout: 15_000, interval: 100 },
    );
  };

  const running: RunOn = { status: 'in_progress', at: '2099-01-01T01:00:00Z' };
  const ended = (conclusion: 'success' | 'failure'): RunOn => ({
    status: 'completed',
    conclusion,
    at: '2099-01-01T01:30:00Z',
  });

  /** What tf does to trains when main moves under them, and to pull requests waiting behind a train in flight (#2379). */
  describe('Trains when main moves', () => {
    /**
     * A train behind main that GitHub marks as conflicting can't land, but rebuilding it mid-run would still cancel its
     * run. tf leaves it until the run ends, then rebuilds it on the new main with its riders (#2379, #2462).
     */
    test('It leaves a conflicting regular train alone while its run is in progress, then rebuilds it on the new main once the run fails', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      const newMain = moveMain(cwd);
      const requests = await wiremockRequests();
      const conflicting = [TRAIN_PR];
      await runTf({
        fixture: fixture_27(heads, {
          train,
          conflicting,
          runs: { [train]: running },
        }),
        log: requests.log,
        cwd,
        env: env_27,
      });

      await ticked(requests.log, train);
      expect(branch_27(origin, 'train')).toBe(train);

      wiremockEnv(
        fixture_27(heads, {
          train,
          conflicting,
          runs: { [train]: ended('failure') },
        }),
        requests.log,
      );
      const rebuilt = await pushed_27(origin, 'train', head => head !== train);
      expect([
        contains_27(origin, newMain, rebuilt),
        ...[...heads.values()].map(head => contains_27(origin, head, rebuilt)),
      ]).toEqual([true, true, true]);
    }, 45_000);

    /**
     * When one fix train lands, every other fix train falls behind main, here `train-2`. Rebuilding one whose run is in
     * progress would cancel that run, so each landing would throw away the others' runs. tf leaves it until its run ends.
     * Behind main alone it then lands as it is; one GitHub marks as conflicting is rebuilt on the new main (#2379, #2320,
     * #2462).
     */
    test('It leaves a conflicting fix train alone while its run is in progress, then rebuilds it on the new main once the run ends', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const fixTrain = pushTrain(cwd, main, heads, 'train-2');
      const newMain = moveMain(cwd);
      const fixTrains = [{ number: 50, branch: 'train-2', sha: fixTrain }];
      const conflicting = [50];
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_27(heads, {
          fixTrains,
          conflicting,
          runs: { [fixTrain]: { ...running, branch: 'train-2' } },
        }),
        log: requests.log,
        cwd,
        env: env_27,
      });

      await ticked(requests.log, fixTrain);
      expect(branch_27(origin, 'train-2')).toBe(fixTrain);

      wiremockEnv(
        fixture_27(heads, {
          fixTrains,
          conflicting,
          runs: { [fixTrain]: { ...ended('success'), branch: 'train-2' } },
        }),
        requests.log,
      );
      const rebuilt = await pushed_27(
        origin,
        'train-2',
        head => head !== fixTrain,
      );
      expect([
        contains_27(origin, newMain, rebuilt),
        ...[...heads.values()].map(head => contains_27(origin, head, rebuilt)),
      ]).toEqual([true, true, true]);
      expect(branch_27(origin, 'train')).toBe('');
    }, 45_000);
  });
});

/**
 * How tf reads the state of a train's "Train tests" run, from outside (#2379): a run that was cancelled, a run that
 * still waits for a runner, and a train that ends up with nothing on it. Each spec starts tf with `merge = "train"` and
 * watches only what it pushes to the repo's origin and what it sends GitHub, as #2367 asks.
 */
describe('merging/trains/run-states', () => {
  // A train pushed as tf builds one, but dated long ago, so tf's own rebuild on the same main can never share its sha.
  const oldTrain = (
    cwd: string,
    main: string,
    heads: Map<number, string>,
    name = 'train',
  ) => {
    const run = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=tf',
          '-c',
          'user.email=tf@example.com',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        {
          cwd,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          env: {
            ...process.env,
            GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
            GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
          },
        },
      ).trim();
    run('checkout', '-q', '--detach', main);
    for (const [pull, head] of heads) {
      run(
        'merge',
        '-q',
        '--no-ff',
        '-m',
        `Train: pull request #${pull} from issue-${pull}`,
        head,
      );
    }
    run('push', '-q', '--force', 'origin', `HEAD:refs/heads/${name}`);
    const sha = run('rev-parse', 'HEAD');
    run('checkout', '-q', 'main');
    return sha;
  };

  // Resolves once tf has run `count` more train ticks, from the loop's own tick lines, so a spec can tell that something
  // did not happen. Ticks read main's rulesets from tf's copy, so a ruleset read no longer counts them (#3398).
  const ticks = async (loop: Awaited<ReturnType<typeof runTf>>, count = 4) => {
    const start = loop.ticks();
    await vi.waitFor(
      () => {
        if (loop.ticks() < start + count) {
          throw new Error(
            `only ${loop.ticks() - start} train ticks since the wait began`,
          );
        }
      },
      { timeout: 15_000, interval: 100 },
    );
  };

  /**
   * A cancelled "Train tests" run counts as neither passed nor failed (#2232, #2379). Counted as failed, it would split
   * riders that did nothing wrong, or hold a lone one as the culprit. Counted as passed, a train would wait for a landing
   * that never comes, since the required check never passed. So tf rebuilds the train, which runs its tests again.
   */
  describe('A train whose run was cancelled', () => {
    /**
     * Two riders would split into two fix trains on a failure. On a cancel, tf rebuilds `train` from main with both, and
     * pushes no fix train and opens no pull request.
     */
    test('It rebuilds a cancelled train of two pull requests with both, and splits nothing', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = oldTrain(cwd, main, heads);
      const requests = await wiremockRequests();
      const runs = {
        [train]: {
          status: 'completed' as const,
          conclusion: 'cancelled' as const,
        },
      };
      const loop = await runTf({
        fixture: fixture_28(heads, { train, runs }),
        log: requests.log,
        cwd,
        env: env_28,
      });

      const rebuilt = await pushed_28(origin, 'train', head => head !== train);
      expect([
        contains_28(origin, main, rebuilt),
        contains_28(origin, heads.get(12) ?? '', rebuilt),
        contains_28(origin, heads.get(15) ?? '', rebuilt),
      ]).toEqual([true, true, true]);
      await ticks(loop);
      expect(otherTrains(origin)).toEqual([]);
      expect(opened_28(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * A lone rider would be held on `culprit-<N>` as the culprit on a failure, and sent back to its agent. On a cancel,
     * tf rebuilds `train` with it instead, and holds nothing.
     */
    test('It rebuilds a cancelled train of one pull request with it, and holds no culprit', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      const train = oldTrain(cwd, main, heads);
      const requests = await wiremockRequests();
      const runs = {
        [train]: {
          status: 'completed' as const,
          conclusion: 'cancelled' as const,
        },
      };
      const loop = await runTf({
        fixture: fixture_28(heads, { train, runs }),
        log: requests.log,
        cwd,
        env: env_28,
      });

      const rebuilt = await pushed_28(origin, 'train', head => head !== train);
      expect(contains_28(origin, heads.get(12) ?? '', rebuilt)).toBe(true);
      await ticks(loop);
      expect(otherTrains(origin)).toEqual([]);
      expect(opened_28(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * A fix train on the current main whose run was cancelled never passes its check, so auto-merge never lands it. tf
     * rebuilds it on its branch, here the half `split-40-b`, with the same members, and splits it no further.
     */
    test('It rebuilds a cancelled fix train on the current main with its members, and splits nothing', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const fixTrain = oldTrain(cwd, main, heads, 'split-40-b');
      const requests = await wiremockRequests();
      const options = {
        fixTrains: [{ number: 42, branch: 'split-40-b', sha: fixTrain }],
        runs: {
          [fixTrain]: {
            status: 'completed' as const,
            conclusion: 'cancelled' as const,
            branch: 'split-40-b',
          },
        },
      };
      const loop = await runTf({
        fixture: fixture_28(heads, options),
        log: requests.log,
        cwd,
        env: env_28,
      });

      const rebuilt = await pushed_28(
        origin,
        'split-40-b',
        head => head !== fixTrain,
      );
      expect([
        contains_28(origin, main, rebuilt),
        contains_28(origin, heads.get(12) ?? '', rebuilt),
        contains_28(origin, heads.get(15) ?? '', rebuilt),
      ]).toEqual([true, true, true]);
      await ticks(loop);
      expect(otherTrains(origin)).toEqual(['split-40-b']);
      expect(opened_28(requests.log)).toEqual([]);
    }, 45_000);
  });

  /**
   * A train left with nothing to carry is closed (#2065, #2379). Whether GitHub closes a pull request whose head equals
   * its base is unconfirmed. Left open, an empty train pull request would have nothing to test and hold back the next
   * train, so tf closes it, and the next pull request opens a new one.
   */
  describe('An empty train', () => {
    /** The open train's only rider closed, so its rebuild merges nothing and leaves nothing out. */
    test('It closes the open train pull request once its only rider closed, and opens none', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      const train = oldTrain(cwd, main, heads);
      const requests = await wiremockRequests();
      const loop = await runTf({
        fixture: fixture_28(heads, {
          train,
          failed: '2099-01-01T01:00:00Z',
          closed: [12],
        }),
        log: requests.log,
        cwd,
        env: env_28,
      });

      await vi.waitFor(
        () => expect(closedPulls(requests.log)).toContain(TRAIN_PR),
        { timeout: 15_000 },
      );
      expect(await pushed_28(origin, 'train', head => head === main)).toBe(
        main,
      );
      await ticks(loop);
      expect(opened_28(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * The open train's only rider is already in main, as when another train landed it, and the train's run was cancelled.
     * Its rebuild has nothing to merge (#2232, #2462).
     */
    test('It closes the open train pull request once its only rider merged into main, and opens none', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      const train = oldTrain(cwd, main, heads);
      git_28(
        cwd,
        'merge',
        '-q',
        '--no-ff',
        '-m',
        'Merge pull request #12',
        heads.get(12) ?? '',
      );
      git_28(cwd, 'push', '-q', 'origin', 'HEAD:main');
      const merged = git_28(cwd, 'rev-parse', 'HEAD');
      const requests = await wiremockRequests();
      const runs = {
        [train]: {
          status: 'completed' as const,
          conclusion: 'cancelled' as const,
        },
      };
      const loop = await runTf({
        fixture: fixture_28(heads, { train, runs }),
        log: requests.log,
        cwd,
        env: env_28,
      });

      await vi.waitFor(
        () => expect(closedPulls(requests.log)).toContain(TRAIN_PR),
        { timeout: 15_000 },
      );
      expect(await pushed_28(origin, 'train', head => head === merged)).toBe(
        merged,
      );
      await ticks(loop);
      expect(opened_28(requests.log)).toEqual([]);
    }, 45_000);
  });
});

/**
 * How a failed train splits, from the outside (#2401): tf started with `merge = "train"` on a repo whose origin is a
 * local bare repo, and watched only through what it pushes there, what it sends GitHub and which agents it starts.
 * Each half of a failed batch is tested on its own, and a half that fails splits again until one pull request is left,
 * the culprit. No spec here imports tf's code, as #2367 asks.
 */
describe('merging/trains/train-split', () => {
  /** A failed train or fix train narrowing down to its culprit (#2401). */
  describe('A failed train splits', () => {
    /**
     * A failed train of four splits into its lower and upper halves by pull request number (#2401): `split-40-a` with
     * #12 and #15, `split-40-b` with #18 and #21, named after the train's pull request #40 (#2580). Each is main with
     * only its half merged in, so a passing half lands without the other, and each gets its own pull request into main.
     */
    test('It splits a failed train of four pull requests into its lower and upper halves', async () => {
      const { cwd, origin, main, heads } = await trainRepo_29([12, 15, 18, 21]);
      const train = pushTrain_29(cwd, main, heads);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_29(heads, { train, failed: '2099-01-01T01:00:00Z' }),
        log: requests.log,
        cwd,
        env: env_29,
      });

      const lower = await pushed_29(origin, 'split-40-a');
      const upper = await pushed_29(origin, 'split-40-b');
      expect([
        contains_29(origin, main, lower),
        members(origin, lower, heads),
      ]).toEqual([true, [12, 15]]);
      expect([
        contains_29(origin, main, upper),
        members(origin, upper, heads),
      ]).toEqual([true, [18, 21]]);
      await vi.waitFor(
        () =>
          expect(
            opened_29(requests.log).map(
              ({ head, base }) => `${head} -> ${base}`,
            ),
          ).toEqual(
            expect.arrayContaining([
              'split-40-a -> main',
              'split-40-b -> main',
            ]),
          ),
        { timeout: 15_000 },
      );
    }, 45_000);

    /**
     * A fix train's pull request body lists its members, one `- #N` line each (#2401), so whoever opens it on GitHub sees
     * which pull requests it tests. With an odd count the lower half takes the extra one.
     */
    test("Each fix train's pull request body lists its members", async () => {
      const { cwd, main, heads } = await trainRepo_29([12, 15, 18]);
      const train = pushTrain_29(cwd, main, heads);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_29(heads, { train, failed: '2099-01-01T01:00:00Z' }),
        log: requests.log,
        cwd,
        env: env_29,
      });

      const listedIn = (head: string) =>
        opened_29(requests.log)
          .find(pull => pull.head === head)
          ?.body.match(/^- #\d+$/gm);
      await vi.waitFor(
        () => {
          expect(listedIn('split-40-a')).toEqual(['- #12', '- #15']);
          expect(listedIn('split-40-b')).toEqual(['- #18']);
        },
        { timeout: 15_000 },
      );
    }, 45_000);

    /**
     * A fix train whose run failed with two pull requests on it splits again (#2401): `split-39-a`, the lower half of
     * train #39, becomes `split-39-aa` with #12 and `split-39-ab` with #15, each with a pull request of its own, and its
     * own branch is deleted (#2580). Each half is now one pull request, so the next failure names the culprit.
     */
    test('It splits a failed fix train of two pull requests into one fix train per pull request', async () => {
      const { cwd, origin, main, heads } = await trainRepo_29([12, 15]);
      const fixTrain = pushFixTrain(cwd, main, heads, [12, 15], 'split-39-a');
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_29(heads, {
          fixTrains: [{ number: 40, ...fixTrain }],
        }),
        log: requests.log,
        cwd,
        env: env_29,
      });

      const twelve = await pushed_29(origin, 'split-39-aa');
      const fifteen = await pushed_29(origin, 'split-39-ab');
      expect([
        contains_29(origin, main, twelve),
        members(origin, twelve, heads),
      ]).toEqual([true, [12]]);
      expect([
        contains_29(origin, main, fifteen),
        members(origin, fifteen, heads),
      ]).toEqual([true, [15]]);
      await vi.waitFor(
        () =>
          expect(opened_29(requests.log).map(({ head }) => head)).toEqual(
            expect.arrayContaining(['split-39-aa', 'split-39-ab']),
          ),
        {
          timeout: 15_000,
        },
      );
      await vi.waitFor(
        () => expect(branchHead_29(origin, 'split-39-a')).toBe(''),
        { timeout: 15_000, interval: 100 },
      );
    }, 45_000);

    /**
     * A split is built on the main commit its failed train was built on, not on main as it is at the split (#3535). Each
     * half then tests a subset of exactly what failed: main moving, or breaking, in the meantime can't make every half
     * fail and end the halving on an innocent pull request.
     */
    test("It builds a failed train's halves on the train's own base, even once main has moved", async () => {
      const { cwd, origin, main, heads } = await trainRepo_29([12, 15, 18, 21]);
      const train = pushTrain_29(cwd, main, heads);
      const moved = moveMain(cwd);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_29(heads, { train, failed: '2099-01-01T01:00:00Z' }),
        log: requests.log,
        cwd,
        env: env_29,
      });

      const lower = await pushed_29(origin, 'split-40-a');
      const upper = await pushed_29(origin, 'split-40-b');
      expect([
        contains_29(origin, main, lower),
        contains_29(origin, moved, lower),
        members(origin, lower, heads),
      ]).toEqual([true, false, [12, 15]]);
      expect([
        contains_29(origin, main, upper),
        contains_29(origin, moved, upper),
        members(origin, upper, heads),
      ]).toEqual([true, false, [18, 21]]);
    }, 45_000);

    /**
     * A failed half that splits again builds its own halves on the same base it was built on (#3535), so every level of
     * the halving tests a subset of the first train that failed.
     */
    test("It builds a failed fix train's halves on the fix train's own base, even once main has moved", async () => {
      const { cwd, origin, main, heads } = await trainRepo_29([12, 15]);
      const fixTrain = pushFixTrain(cwd, main, heads, [12, 15], 'split-39-a');
      const moved = moveMain(cwd);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_29(heads, {
          fixTrains: [{ number: 40, ...fixTrain }],
        }),
        log: requests.log,
        cwd,
        env: env_29,
      });

      const twelve = await pushed_29(origin, 'split-39-aa');
      const fifteen = await pushed_29(origin, 'split-39-ab');
      expect([
        contains_29(origin, main, twelve),
        contains_29(origin, moved, twelve),
        members(origin, twelve, heads),
      ]).toEqual([true, false, [12]]);
      expect([
        contains_29(origin, main, fifteen),
        contains_29(origin, moved, fifteen),
        members(origin, fifteen, heads),
      ]).toEqual([true, false, [15]]);
    }, 45_000);
  });
});

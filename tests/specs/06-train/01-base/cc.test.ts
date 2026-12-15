/** 06-train/01-base, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { describe } from 'vitest';
import { expect } from 'vitest';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { branchHead } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { fixTrains as fixTrains_1 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { landOnMain } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pathOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { bodyOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { git } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { listed } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_5 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_5 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_6 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_6 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { vi } from 'vitest';
import { branch } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { moveMain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushTrain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo as repo_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { TRAIN_PR } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { startTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { commitOn } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_8 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { otherTrains } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo as repo_8 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { fixture as fixture_9 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { git as git_9 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import type { RunOn } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { execFileSync } from 'node:child_process';
import { fixture as fixture_10 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { test } from 'curtaincall-cli/vitest';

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

  const cancels = (loop: Awaited<ReturnType<typeof runLoop>>, id: number) =>
    loop
      .sent()
      .filter(
        request =>
          request.method === 'POST' &&
          pathOf(request) === `/actions/runs/${id}/cancel`,
      ).length;

  /** What tf does with the trains while main fails (#3542). */
  describe('Under merge = train, while main fails', () => {
    /** The regular train built on the failing commit tests nothing useful, so its run is cancelled and nothing rebuilds it yet. */
    test('It cancels the run of a train built on the failing main and leaves the train as it is', async () => {
      const { origin, author, main, heads } = await repos([12, 15]);
      const train = buildBranch(author, 'train', [12, 15], heads);
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        feeder(15, heads[15] ?? ''),
        { number: 40, ref: 'train', sha: train, autoMerge: true },
      ]);
      fixture.runs(train, trainRun(9, train, null, 'in_progress'));
      fixture.write('actions/runs/9/cancel.202.json', {});
      failingAt(fixture, main);
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => cancels(loop, 9), { timeout: 30_000 })
        .toBeGreaterThan(0);
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(4);
      expect(branchHead(origin, 'train')).toBe(train);
      expect(fixTrains_1(origin)).toEqual([]);
    }, 90_000);

    /** A train built before main broke was tested on a good main, so its run goes on and it lands as usual (#2462). */
    test('It leaves the run of a train built before main broke', async () => {
      const { origin, author, heads } = await repos([12]);
      const train = buildBranch(author, 'train', [12], heads);
      const broken = landOnMain(author, 'broken.txt');
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        { number: 40, ref: 'train', sha: train, autoMerge: true },
      ]);
      fixture.mainHead(broken);
      fixture.runs(train, trainRun(9, train, null, 'in_progress'));
      fixture.write('actions/runs/9/cancel.202.json', {});
      failingAt(fixture, broken);
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(4);
      expect(cancels(loop, 9)).toBe(0);
      expect(branchHead(origin, 'train')).toBe(train);
    }, 90_000);

    /** A split built on the failing main is dropped: its run is cancelled and its branch deleted, so its pull requests rejoin one train later. */
    test('It cancels and drops a split built on the failing main', async () => {
      const { origin, author, main, heads } = await repos([12, 15]);
      const split = buildBranch(author, 'split-39-a', [12, 15], heads);
      const fixture = github([
        feeder(12, heads[12] ?? ''),
        feeder(15, heads[15] ?? ''),
        { number: 40, ref: 'split-39-a', sha: split, autoMerge: true },
      ]);
      fixture.runs(split, trainRun(9, split, null, 'in_progress'));
      fixture.write('actions/runs/9/cancel.202.json', {});
      failingAt(fixture, main);
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => cancels(loop, 9), { timeout: 30_000 })
        .toBeGreaterThan(0);
      await expect
        .poll(() => fixTrains_1(origin), { timeout: 30_000 })
        .toEqual([]);
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(4);
      expect(branchHead(origin, 'train')).toBe('');
    }, 90_000);

    /** No new train starts until the fixer's change lands: one built now would sit on the failing main. */
    test('It builds no train for waiting pull requests', async () => {
      const { origin, main, heads } = await repos([12]);
      const fixture = github([feeder(12, heads[12] ?? '')]);
      failingAt(fixture, main);
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(4);
      expect(branchHead(origin, 'train')).toBe('');
      expect(fixTrains_1(origin)).toEqual([]);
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
    const main = landOnMain(setup.author);
    fixture.mainHead(main);
    return { ...setup, failed, fixture, main };
  };

  /**
   * Seen 2026-12-09: #2193 failed alone at 17:00:40 and main moved at 17:00:51. tf must leave the fix train at the head
   * that failed, since testing it again on the newer main would retry a failed run.
   */
  test('Under merge = train, a failed one-member fix train behind main is not rebuilt before its culprit is answered', async () => {
    const { origin, failed, fixture } = await failedBehindMain();
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(4);
    expect(branchHead(origin, 'split-40-b')).toBe(failed);
  }, 90_000);
});

/**
 * When a failed train splits into several fix trains, each one that lands moves main and leaves the others behind it. A
 * fix train whose run is still in progress keeps that run: tf does not rebuild it until the run ends, so splitting n
 * pull requests costs about n runs rather than n squared (#2320). Once its run passes it lands as it is, though behind
 * main: main moving alone rebuilds nothing (#2462). Driven through `tf run` against a local origin and fixture GitHub
 * (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/train/fix-train-in-flight', () => {
  const { repos, runLoop } = sharedLoop();

  // split-40-a, a half of failed train #40 with #12 and #15, open as pull request #41 with one run on its head, then
  // main moves under it, as when another fix train lands.
  const leftBehind = async (status: 'in_progress' | 'completed') => {
    const { origin, author, checkout, heads } = await repos([12, 15]);
    const fixTrain = buildBranch(author, 'split-40-a', [12, 15], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      { number: 41, ref: 'split-40-a', sha: fixTrain, autoMerge: true },
    ]);
    fixture.runs(
      fixTrain,
      trainRun(9, fixTrain, status === 'completed' ? 'success' : null, status),
    );
    landOnMain(author);
    return { origin, checkout, fixTrain, fixture };
  };

  /** A fix train left behind main by another one landing, while its own run is in progress and after it ends (#2320). */
  describe('Under merge = train, a fix train left behind main by another landing', () => {
    /**
     * Rebuilding it would force-push its branch and cancel its run, so every landing threw away the runs of every other
     * fix train still testing. Its branch stays where it is until the run ends.
     */
    test('keeps its run in progress: ticks leave its branch as it is', async () => {
      const { origin, fixTrain, fixture } = await leftBehind('in_progress');
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(6);
      expect(branchHead(origin, 'split-40-a')).toBe(fixTrain);
    }, 90_000);

    /**
     * Main doesn't require branches up to date, so a run that passed lands the fix train though main moved under it.
     * Rebuilding it would retest it for nothing (#2462).
     */
    test('is not rebuilt once its run has passed: ticks leave its branch as it is', async () => {
      const { origin, fixTrain, fixture } = await leftBehind('completed');
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(loop.ticks, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(6);
      expect(branchHead(origin, 'split-40-a')).toBe(fixTrain);
    }, 90_000);
  });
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
   * A train landing while a fix train is open leaves that fix train behind main. Rebuilding it there would test it again
   * for nothing: its passed run stands and it lands as it is (#2462).
   */
  test('Under merge = train, ticks leave a green fix train behind main as it is', async () => {
    const { origin, author, fixTrain, fixture } = await greenFixTrain();
    landOnMain(author);
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(6);
    expect(branchHead(origin, 'split-40-a')).toBe(fixTrain);
  }, 90_000);

  /**
   * The other side of the same check: a green fix train already on main's head is left as it is. Rebuilding it would
   * throw away its passed run and test it again for nothing.
   */
  test('Under merge = train, ticks leave a green fix train on the current main as it is', async () => {
    const { origin, fixTrain, fixture } = await greenFixTrain();
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(6);
    expect(branchHead(origin, 'split-40-a')).toBe(fixTrain);
  }, 90_000);
});

/**
 * A failed train whose only pull request doesn't merge onto main settles: the build writes that pull request's head
 * under "Left out" in the train pull request's body, and the next tick reads it back and leaves the train alone
 * (#2053). Without this, a label or pattern drift between writer and reader rebuilds the train on every tick. Driven
 * through `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/train-left-out', () => {
  const LEFT_OUT = "Left out, as they don't merge cleanly:";

  /**
   * The first tick tries #12, can't merge it, and names its head under "Left out". The next ticks read that list back
   * from the train pull request and don't rebuild: the body is written once and `train` stays where it is. GitHub still
   * reports #12 as clean; only git finds the conflict.
   */
  test('Under merge = train, a failed train whose only pull request conflicts on merge is rebuilt once, not every tick', async () => {
    const { origin, author, checkout, heads } = await repos_5([12]);
    writeFileSync(path.join(author, 'pull-12.txt'), 'from main\n');
    git(author, 'add', 'pull-12.txt');
    git(author, 'commit', '-q', '-m', 'from main');
    git(
      author,
      'push',
      '-q',
      'origin',
      'HEAD:refs/heads/main',
      'HEAD:refs/heads/train',
    );
    const train = git(author, 'rev-parse', 'HEAD');
    const head = heads[12] ?? '';
    const trainPull = { number: 40, ref: 'train', sha: train, autoMerge: true };
    const fixture = github([feeder(12, head), trainPull]);
    fixture.runs(train, trainRun(900, train, 'failure'));
    const loop = await runLoop_5(checkout, fixture.dir, { refresh: 3000 });
    const writes = () =>
      loop
        .sent()
        .filter(
          request =>
            request.method === 'PATCH' && pathOf(request) === '/pulls/40',
        );
    await expect.poll(() => writes().length, { timeout: 30_000 }).toBe(1);
    const written = String(
      bodyOf(writes()[0] ?? { method: '', url: '', body: '' })?.body,
    );
    // GitHub keeps the body tf wrote.
    fixture.write('pulls/40.json', { ...listed(trainPull), body: written });
    expect(written.slice(written.indexOf(LEFT_OUT))).toContain(
      `#12 at ${head}`,
    );
    const settled = loop.ticks();
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(settled + 6);
    expect(writes()).toHaveLength(1);
    expect(branchHead(origin, 'train')).toBe(train);
  }, 90_000);
});

/**
 * tf starts no more train runs than the repository's runners can take (#2330). Ten "Train tests" runs once waited on
 * GitHub at once, so only two moved and nothing landed for an hour. A train run still waiting for a runner shows the
 * runners are full, whatever their limit in that repository, so tf starts no other until it gets one. Driven through
 * `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/train-runners-busy', () => {
  /**
   * A fix train that conflicts with main would be rebuilt, which starts its run again (#2462). While another train's run
   * still waits for a runner, that run would only queue behind it, so tick after tick leaves the fix train as it is.
   */
  test('Under merge = train, a tick starts no train run while another train run waits for a runner', async () => {
    const { origin, author, checkout, heads } = await repos_6([12, 15]);
    const behind = buildBranch(author, 'split-40-a', [12], heads);
    const queued = buildBranch(author, 'split-40-b', [15], heads);
    landOnMain(author);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      {
        number: 41,
        ref: 'split-40-a',
        sha: behind,
        autoMerge: true,
        conflicting: true,
      },
      { number: 42, ref: 'split-40-b', sha: queued, autoMerge: true },
    ]);
    fixture.runs(behind, trainRun(9, behind, 'success'));
    fixture.runs(queued, trainRun(10, queued, null, 'queued'));
    const loop = await runLoop_6(checkout, fixture.dir);
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(6);
    expect(branchHead(origin, 'split-40-a')).toBe(behind);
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
    `repos/${repo_7}/actions/workflows/train-tests.yml/runs?head_sha=${sha}`;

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

  /** tf stores nothing, so a restart mid-train derives the same train from git and GitHub and leaves it be (#2379). */
  describe('tf restarting mid-train', () => {
    /**
     * With the train's run in progress, a tf killed and started again must find the train it built and wait on its run:
     * no push to origin, no new pull request, no second auto-merge, while it ticks.
     */
    test('A tf started again while the train tests neither rebuilds the train nor opens or arms a pull request', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      const { pushes } = watchPushes(origin);
      const runs = runsPath(train);
      const requests = await wiremockRequests();
      const options = {
        fixture: fixture_7(heads, {
          train,
          runs: { [train]: { status: 'in_progress' } },
        }),
        log: requests.log,
        cwd,
        env,
      };

      const first = await startTf(terminal, options);
      await waitForReads(requests.log, runs, 2);
      first.term.kill();
      const before = reads(requests.log, runs);

      await startTf(terminal, options);
      await waitForReads(requests.log, runs, before + 3);

      expect(branch(origin, 'train')).toBe(train);
      expect(pushes()).toEqual([]);
      expect(opened(requests.log)).toEqual([]);
      expect(
        requestLog(requests.log).filter(
          ({ url, body }) =>
            url.endsWith('/graphql') && body.includes(`PR_${TRAIN_PR}`),
        ),
      ).toEqual([]);
    }, 45_000);
  });
});

/**
 * Feeders that go wrong, from outside (#2379): a pull request GitHub marks as conflicting, two pull requests that
 * conflict with each other, and a pull request pushed or closed while its train is out. Each spec starts tf with
 * `merge = "train"` and watches only what it pushes to the repo's origin and what it sends GitHub (#2376, #2367).
 */
describe('merging/trains/feeders', () => {
  type Logged = ReturnType<typeof requestLog>[number];

  const isConflictsRead = ({ url, body }: Logged) =>
    url.endsWith('/graphql') && body.includes('query Conflicts');

  const isRunsRead =
    (sha: string) =>
    ({ url }: Logged) => {
      const { pathname, searchParams } = new URL(url);
      return (
        pathname.endsWith('/actions/workflows/train-tests.yml/runs') &&
        searchParams.get('head_sha') === sha
      );
    };

  const isTrainBodyWrite = ({ method, url }: Logged) =>
    method === 'PATCH' &&
    new URL(url).pathname === `/repos/${repo_8}/pulls/${TRAIN_PR}`;

  // Resolves once tf has sent `count` more requests matching `read` after the log's first `from`, so that many ticks passed.
  const ticks = (
    log: string,
    read: (request: Logged) => boolean,
    count: number,
    from = 0,
  ) =>
    vi.waitFor(
      () => {
        const seen = requestLog(log).slice(from).filter(read).length;
        if (seen < count) {
          throw new Error(`${seen} of ${count} ticks so far`);
        }
      },
      { timeout: 15_000, interval: 100 },
    );

  const headOf = (heads: Map<number, string>, pull: number) =>
    heads.get(pull) ?? '';

  /**
   * A feeder GitHub marks as conflicting with main is not a candidate: its own agent resolves the conflict first, so the
   * train goes without it (#1799).
   */
  describe('A feeder that conflicts with main', () => {
    /** With only the conflicting feeder open there is nothing to ride, so tf pushes no train and opens no pull request (#2379, #1799). */
    test('It opens no train when the only feeder conflicts with main', async () => {
      const { cwd, origin, heads } = await trainRepo([12]);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_8(heads, { conflicting: [12] }),
        log: requests.log,
        cwd,
        env,
      });

      await ticks(requests.log, isConflictsRead, 5);
      expect(branch(origin, 'train')).toBe('');
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);
  });

  /**
   * Two feeders that each merge onto main but not onto each other: the build merges the first, aborts the second and
   * lists it as left out in the train pull request's body, so the next tick knows not to rebuild for it (#2053).
   */
  describe('A feeder that conflicts with another feeder', () => {
    /**
     * A failed train with no riders whose body lists the one feeder as left out is left alone: tf reads the body back,
     * sees nothing new, and neither moves `train` nor rewrites the body on later ticks (#2379, #2053). Without this, a
     * drift between the body tf writes and the one it reads rebuilds the train every tick.
     */
    test('It does not rebuild a failed train for a feeder its last build left out', async () => {
      const { cwd, origin, heads } = await trainRepo([15], { clash: [15] });
      const main = moveMain(cwd, 'clash.txt');
      const requests = await wiremockRequests();
      await runTf({ fixture: fixture_8(heads), log: requests.log, cwd, env });

      const first = await requests.next(
        ({ method, url }) =>
          method === 'POST' &&
          new URL(url).pathname === `/repos/${repo_8}/pulls`,
      );
      const trainBody = (JSON.parse(first.body) as { body: string }).body;
      expect(trainBody).toContain(`#15 at ${headOf(heads, 15)}`);
      expect(await pushed(origin, 'train')).toBe(main);

      const from = requestLog(requests.log).length;
      wiremockEnv(
        fixture_8(heads, {
          train: main,
          failed: '2099-01-01T01:00:00Z',
          trainBody,
        }),
        requests.log,
      );
      await ticks(requests.log, isRunsRead(main), 5, from);
      expect(
        requestLog(requests.log).slice(from).filter(isTrainBodyWrite),
      ).toEqual([]);
      expect(branch(origin, 'train')).toBe(main);
    }, 45_000);
  });

  /**
   * A rider that gets a new commit while its train is out. While the train's run is in flight, `train` is not touched
   * (#1799). Once a train of several riders has failed, the push doesn't rebuild it: the other riders still split, and
   * the train is rebuilt once every rider has left (#1975).
   */
  describe('A feeder pushed mid-train', () => {
    /** A rider's new head waits for the next train: `train` stays where it is while its run is in progress (#2379, #1799). */
    test('It leaves the train alone while its run is in progress when a rider pushes', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      const pushedHeads = new Map(heads).set(
        15,
        commitOn(
          cwd,
          headOf(heads, 15),
          'refs/pull/15/head',
          'pr-15.txt',
          '15 again\n',
        ),
      );
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_8(pushedHeads, {
          train,
          runs: { [train]: { status: 'in_progress' } },
        }),
        log: requests.log,
        cwd,
        env,
      });

      await ticks(requests.log, isRunsRead(train), 5);
      expect(branch(origin, 'train')).toBe(train);
      expect(requestLog(requests.log).filter(isTrainBodyWrite)).toEqual([]);
      expect(opened(requests.log)).toEqual([]);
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

  // Lands `head` on main with a merge commit, as GitHub lands a train's pull request. Returns main's new head.
  const land = (cwd: string, head: string, message: string) => {
    git_9(cwd, 'fetch', '-q', 'origin', 'main');
    git_9(cwd, 'checkout', '-q', '--detach', 'origin/main');
    git_9(cwd, 'merge', '-q', '--no-ff', '-m', message, head);
    git_9(cwd, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    const sha = git_9(cwd, 'rev-parse', 'HEAD');
    git_9(cwd, 'checkout', '-q', 'main');
    return sha;
  };

  // A pull request whose head was committed `minutes` ago: tf counts how long a pull request has waited from its head's
  // commit time.
  const pullAt = (cwd: string, main: string, pull: number, minutes: number) =>
    commitOn(
      cwd,
      main,
      `refs/pull/${pull}/head`,
      `pr-${pull}.txt`,
      `${pull}\n`,
      new Date(Date.now() - minutes * 60_000),
    );

  const running: RunOn = { status: 'in_progress', at: '2099-01-01T01:00:00Z' };
  const ended = (conclusion: 'success' | 'failure'): RunOn => ({
    status: 'completed',
    conclusion,
    at: '2099-01-01T01:30:00Z',
  });

  /** What tf does to trains when main moves under them, and to pull requests waiting behind a train in flight (#2379). */
  describe('Trains when main moves', () => {
    /**
     * The regular train's run tests the train as built, and rebuilding the branch mid-run would cancel it. So while its
     * run is in progress tf leaves `train` alone even behind main. Main requires its check but not up to date, so once the
     * run passes, auto-merge lands the train as it is: tf rebuilds nothing for main moving alone (#2379, #2462).
     */
    test('It leaves the regular train alone behind main while its run is in progress, and after the run passes', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      moveMain(cwd);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_9(heads, { train, runs: { [train]: running } }),
        log: requests.log,
        cwd,
        env,
      });

      await ticked(requests.log, train);
      expect(branch(origin, 'train')).toBe(train);

      wiremockEnv(
        fixture_9(heads, { train, runs: { [train]: ended('success') } }),
        requests.log,
      );
      await ticked(requests.log, train);
      expect(branch(origin, 'train')).toBe(train);
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * One fix train landing, `split-40-a`, moves main to include its members, while another, `split-40-b`, is mid-run.
     * The other keeps its run and its branch. The landed one's branch is deleted, and its members, now on main, ride no
     * train again, so nothing rebuilds them and no pull request opens for them (#2379, #2320).
     */
    test('It keeps a fix train mid-run when another lands, and deletes the landed one without rebuilding its members', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const landed = pushTrain(
        cwd,
        main,
        new Map([[12, heads.get(12) ?? '']]),
        'split-40-a',
      );
      const testing = pushTrain(
        cwd,
        main,
        new Map([[15, heads.get(15) ?? '']]),
        'split-40-b',
      );
      const newMain = land(
        cwd,
        landed,
        'Merge pull request #50 from thekevinbot/split-40-a',
      );
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_9(heads, {
          fixTrains: [{ number: 51, branch: 'split-40-b', sha: testing }],
          runs: { [testing]: { ...running, branch: 'split-40-b' } },
        }),
        log: requests.log,
        cwd,
        env,
      });

      await vi.waitFor(() => expect(branch(origin, 'split-40-a')).toBe(''), {
        timeout: 15_000,
        interval: 100,
      });
      await ticked(requests.log, testing);
      expect(branch(origin, 'split-40-b')).toBe(testing);
      expect(branch(origin, 'train')).toBe('');
      expect(branch(origin, 'main')).toBe(newMain);
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * A pull request opened while the train is testing waits for the next train: tf leaves `train` alone, so the run in
     * flight finishes, and starts nothing for one pull request that has waited only a moment (#2379, #2217).
     */
    test('It leaves the train in flight alone and starts no other train for one new pull request that has just arrived', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_9(heads, { train, runs: { [train]: running } }),
        log: requests.log,
        cwd,
        env,
      });

      await ticked(requests.log, train, 5);
      expect([branch(origin, 'train'), otherTrains(origin)]).toEqual([
        train,
        [],
      ]);
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * Agents open pull requests faster than a train run takes, so a count of waiting pull requests kept starting small
     * trains side by side, each on a runner of its own. Five pull requests opened within the last 10 minutes start no
     * other train: they wait for the one in flight (#2618).
     */
    test('It starts no other train for five pull requests opened within 10 minutes behind the train in flight', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      for (const [pull, ago] of [
        [15, 10],
        [17, 8],
        [19, 6],
        [21, 4],
        [23, 2],
      ]) {
        heads.set(pull, pullAt(cwd, main, pull, ago));
      }
      const train = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_9(heads, { train, runs: { [train]: running } }),
        log: requests.log,
        cwd,
        env,
      });

      await ticked(requests.log, train, 5);
      expect([branch(origin, 'train'), otherTrains(origin)]).toEqual([
        train,
        [],
      ]);
      expect(opened(requests.log)).toEqual([]);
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

  // A train repo whose pull request heads were committed an hour ago, so each has waited over 30 minutes.
  const longWaiting = (pulls: number[]) =>
    trainRepo(pulls, { committed: new Date(Date.now() - 60 * 60_000) });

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
   * tf starts no more train runs than the runners can take (#2330, #2379). Ten runs once queued at once, so only two
   * moved and nothing landed for an hour. A train run that GitHub shows queued, waiting for a runner, means they are
   * full: until it gets one, tf builds, rebuilds, splits and starts no train, so the runs in flight finish first.
   */
  describe('A train run waiting for a runner', () => {
    /**
     * A failed train of two would split into two fix trains, which starts two runs. While another train's run is
     * queued, here `train-2`'s, tf leaves the failed train as it is and pushes no fix train for it.
     */
    test('It does not split a failed train of two while another train run is queued', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15, 20]);
      const riders = new Map([...heads].filter(([pull]) => pull !== 20));
      const fixTrain = oldTrain(
        cwd,
        main,
        new Map([[20, heads.get(20) ?? '']]),
        'train-2',
      );
      const train = oldTrain(cwd, main, riders);
      const requests = await wiremockRequests();
      const options = {
        train,
        failed: '2099-01-01T01:00:00Z',
        fixTrains: [{ number: 42, branch: 'train-2', sha: fixTrain }],
        runs: { [fixTrain]: { status: 'queued' as const, branch: 'train-2' } },
      };
      const loop = await runTf({
        fixture: fixture_10(heads, options),
        log: requests.log,
        cwd,
        env,
      });

      await ticks(loop);
      expect(otherTrains(origin)).toEqual(['train-2']);
      expect(branch(origin, 'train-2')).toBe(fixTrain);
      expect(branch(origin, 'train')).toBe(train);
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * With no train open, a new pull request would get one built and opened, which starts its run. While another train's
     * run is queued, here `train-2`'s, tf builds no `train` and opens no pull request.
     */
    test("It builds no train for a new pull request while another train's run is queued", async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 20]);
      const fixTrain = oldTrain(
        cwd,
        main,
        new Map([[20, heads.get(20) ?? '']]),
        'train-2',
      );
      const requests = await wiremockRequests();
      const options = {
        fixTrains: [{ number: 42, branch: 'train-2', sha: fixTrain }],
        runs: { [fixTrain]: { status: 'queued' as const, branch: 'train-2' } },
      };
      const loop = await runTf({
        fixture: fixture_10(heads, options),
        log: requests.log,
        cwd,
        env,
      });

      await ticks(loop);
      expect(branch(origin, 'train')).toBe('');
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);

    /**
     * Pull requests waiting behind a train in flight start another train once one has waited over 30 minutes (#2217,
     * #2618). That starts a run, so while the train's own run is still queued, tf starts none and leaves `train` alone.
     */
    test('It starts no next train for pull requests waiting over 30 minutes while the train run is queued', async () => {
      const { cwd, origin, main, heads } = await longWaiting([12, 21, 22, 23]);
      const train = oldTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
      const requests = await wiremockRequests();
      const runs = { [train]: { status: 'queued' as const } };
      const loop = await runTf({
        fixture: fixture_10(heads, { train, runs }),
        log: requests.log,
        cwd,
        env,
      });

      await ticks(loop);
      expect(otherTrains(origin)).toEqual([]);
      expect(branch(origin, 'train')).toBe(train);
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);
  });

  /**
   * A train left with nothing to carry is closed (#2065, #2379). Whether GitHub closes a pull request whose head equals
   * its base is unconfirmed. Left open, an empty train pull request would have nothing to test and hold back the next
   * train, so tf closes it, and the next pull request opens a new one.
   */
  describe('An empty train', () => {
    /** With no train and only a pull request GitHub marks as conflicting, there is nothing to build a train with. */
    test('It builds and opens no train when no pull request can ride one', async () => {
      const { cwd, origin, heads } = await trainRepo([12]);
      const requests = await wiremockRequests();
      const loop = await runTf({
        fixture: fixture_10(heads, { conflicting: [12] }),
        log: requests.log,
        cwd,
        env,
      });

      await ticks(loop);
      expect(branch(origin, 'train')).toBe('');
      expect(opened(requests.log)).toEqual([]);
    }, 45_000);
  });
});

/** 06-train/04-next, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe } from 'vitest';
import { expect } from 'vitest';
import { test } from 'vitest';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { bodyOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { contains } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { git } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { gitIn } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pathOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import type { Sent } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { vi } from 'vitest';
import { branch as branch_3 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { commitOn } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { contains as contains_3 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_3 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_3 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened as opened_3 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { otherTrains } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushTrain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import type { RunOn } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { execFileSync } from 'node:child_process';
import { branch as branch_4 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { contains as contains_4 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_4 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_4 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened as opened_4 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';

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
    /** The second train's pull request lists what it carries, so nobody reads #14 as aboard. */
    test("is not listed in the second train's pull request body", async () => {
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
      expect(contains(origin, heads[13] ?? '', 'refs/heads/train-2')).toBe(
        true,
      );
      expect(contains(origin, heads[14] ?? '', 'refs/heads/train-2')).toBe(
        false,
      );
      const body = String(
        bodyOf(
          opening(loop.sent(), 'train-2') ?? { method: '', url: '', body: '' },
        ).body,
      );
      expect(body).toContain('#13');
      expect(body).not.toContain('#14');
    }, 90_000);
  });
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

  // Pull requests whose heads were committed an hour ago, so they have waited long enough to start a train (#2618).
  const longWaiting = (pulls: number[]) =>
    repos(pulls, 'train', new Date(Date.now() - 60 * 60_000));

  /** The names tf gives each kind of train it starts (#2580). */
  describe('Under merge = train, a train is named by what it is', () => {
    /**
     * A second regular train, started for the pull requests waiting over 30 minutes behind one in flight (#2217, #2618),
     * is `train-2`: the lowest free number. Nothing failed, so nothing in its name says "fix".
     */
    test('Pull requests waiting over 30 minutes behind a train in flight start train-2, titled "Train 2"', async () => {
      const { origin, author, heads } = await longWaiting([12, 13, 14, 15]);
      const train = buildBranch(author, 'train', [12], heads);
      const fixture = github([
        ...[12, 13, 14, 15].map(number => feeder(number, heads[number] ?? '')),
        { number: 40, ref: 'train', sha: train, autoMerge: true },
      ]);
      fixture.runs(train, trainRun(9, train, null, 'in_progress'));
      const loop = await runLoop(fixture.dir);
      await expect
        .poll(() => opened(loop.sent()), { timeout: 30_000 })
        .toEqual([['train-2', 'Train 2']]);
      expect(trainBranches(origin)).toEqual(['train-2']);
      expect(
        [13, 14, 15].map(number =>
          contains(origin, heads[number] ?? '', 'refs/heads/train-2'),
        ),
      ).toEqual([true, true, true]);
    }, 90_000);
  });
});

/**
 * Main moving under trains, from outside (#2379). Main moves whenever a train or fix train lands, often while other
 * trains are still testing. These specs check that tf never cuts a run short when that happens, that main moving alone
 * rebuilds nothing, that a train GitHub marks as conflicting is rebuilt once its run has ended (#2462), and that pull requests waiting behind a train in flight start a train
 * of their own once one has waited over 30 minutes (#2217, #2618). They watch only what tf pushes to the origin and sends GitHub (#2367).
 */
describe('merging/trains/main-moves', () => {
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

  /** What tf does to trains when main moves under them, and to pull requests waiting behind a train in flight (#2379). */
  describe('Trains when main moves', () => {
    /**
     * Once the oldest of those pull requests has waited over 30 minutes, one train starts that carries all five: built
     * on main as `train-2` (#2580) with its own pull request into main, while `train` and its run are untouched
     * (#2379, #2217, #2618).
     */
    test('It starts one train on main as train-2 carrying all five once the oldest has waited over 30 minutes', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      for (const [pull, ago] of [
        [15, 35],
        [17, 33],
        [19, 31],
        [21, 28],
        [23, 26],
      ]) {
        heads.set(pull, pullAt(cwd, main, pull, ago));
      }
      const train = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_3(heads, { train, runs: { [train]: running } }),
        log: requests.log,
        cwd,
        env: env_3,
      });

      const next = await pushed(origin, 'train-2');
      expect(
        [15, 17, 19, 21, 23, 12].map(pull =>
          contains_3(origin, heads.get(pull) ?? '', next),
        ),
      ).toEqual([true, true, true, true, true, false]);
      expect(contains_3(origin, main, next)).toBe(true);
      await vi.waitFor(
        () =>
          expect(opened_3(requests.log)).toContainEqual(
            expect.objectContaining({ head: 'train-2', base: 'main' }),
          ),
        {
          timeout: 15_000,
        },
      );
      expect(otherTrains(origin)).toEqual(['train-2']);
      expect(branch_3(origin, 'train')).toBe(train);
    }, 45_000);

    /**
     * One pull request that has waited over 30 minutes since its head was committed starts another train on its own,
     * so a lone pull request is not held back by a long train run (#2379, #2217).
     */
    test('It starts another train on main as train-2 for one pull request waiting over 30 minutes behind the train in flight', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      heads.set(
        15,
        commitOn(
          cwd,
          main,
          'refs/pull/15/head',
          'pr-15.txt',
          '15\n',
          new Date(Date.now() - 60 * 60 * 1000),
        ),
      );
      const train = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_3(heads, { train, runs: { [train]: running } }),
        log: requests.log,
        cwd,
        env: env_3,
      });

      const next = await pushed(origin, 'train-2');
      expect([
        contains_3(origin, main, next),
        contains_3(origin, heads.get(15) ?? '', next),
        contains_3(origin, heads.get(12) ?? '', next),
      ]).toEqual([true, true, false]);
      await vi.waitFor(
        () =>
          expect(opened_3(requests.log)).toContainEqual(
            expect.objectContaining({ head: 'train-2', base: 'main' }),
          ),
        {
          timeout: 15_000,
        },
      );
      expect(branch_3(origin, 'train')).toBe(train);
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

  /**
   * tf starts no more train runs than the runners can take (#2330, #2379). Ten runs once queued at once, so only two
   * moved and nothing landed for an hour. A train run that GitHub shows queued, waiting for a runner, means they are
   * full: until it gets one, tf builds, rebuilds, splits and starts no train, so the runs in flight finish first.
   */
  describe('A train run waiting for a runner', () => {
    /**
     * The same pull requests behind a train whose run has a runner: tf starts their train, `train-2`, and opens its
     * pull request. This shows the queued case above held back a train that would otherwise start.
     */
    test('It starts the next train for pull requests waiting over 30 minutes once the train run has a runner', async () => {
      const { cwd, origin, main, heads } = await longWaiting([12, 21, 22, 23]);
      const train = oldTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
      const requests = await wiremockRequests();
      const runs = { [train]: { status: 'in_progress' as const } };
      await runTf({
        fixture: fixture_4(heads, { train, runs }),
        log: requests.log,
        cwd,
        env: env_4,
      });

      const next = await pushed(origin, 'train-2');
      expect(
        [21, 22, 23].map(pull =>
          contains_4(origin, heads.get(pull) ?? '', next),
        ),
      ).toEqual([true, true, true]);
      await vi.waitFor(
        () =>
          expect(opened_4(requests.log).map(({ head }) => head)).toContain(
            'train-2',
          ),
        { timeout: 15_000 },
      );
      expect(branch_4(origin, 'train')).toBe(train);
    }, 45_000);
  });
});

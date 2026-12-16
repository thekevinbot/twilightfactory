/** 06-train/02-build, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { expect } from 'vitest';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { commit } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { contains } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { git } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pushPull } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { branchHead } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { describe } from 'vitest';
import { pathOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { bodyOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import type { Listed } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { onTestFinished } from 'vitest';
import { landOnMain as landOnMain_17 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { vi } from 'vitest';
import { pushTrain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { TRAIN_PR } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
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
import { test } from 'curtaincall-cli/vitest';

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

/** 05-pull-request/04-agent, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { test } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { execFileSync } from 'node:child_process';
import { vi } from 'vitest';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { landOnMain as landOnMain_4 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repo } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_4 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_4 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { landOnMain as landOnMain_6 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { describe } from 'vitest';
import { env as env_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { git as git_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { listed } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushed } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushTrain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo as repo_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { branch } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { closedPulls } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_8 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_8 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { git as git_8 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo as repo_8 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env as env_9 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { fixture as fixture_9 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { git as git_9 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { listed as listed_9 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { pushFixTrain } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { repo as repo_9 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';
import { trainRepo as trainRepo_9 } from '../../../utils-scheduled-to-be-deleted/train-repos.ts';

/**
 * Re-claiming an issue whose agent finished must start a new agent. Only a change on the target does that, and a comment is one
 * (#1164). With no complete label, the agent's state file says it finished (#1463). Driven through `tf claim` (#2370).
 */
describe('agent-lifecycle/claim', () => {
  // tf counts a comment as a change on its target unless it carries tf's own marker.
  const TF_MARKER = '<!-- tf:';

  // `tf claim 12` in a checkout whose issue-12 agent left `state`, and the comments it posted, as `<number>/comments` and body.
  const claimWith = async (fixture: string, state: object | undefined) => {
    const cwd = await gitRepo();
    if (state) {
      const file = path.join(
        cwd,
        '.worktrees',
        'issue-12',
        '.state',
        'agent',
        'agent.json',
      );
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(state));
    }
    const { log } = await wiremockRequests();
    const env = { ...process.env, ...wiremockEnv(fixture, log, 'gho_claim') };
    await promisify(execFile)(cli[0], [...cli.slice(1), 'claim', '12'], {
      cwd,
      env,
      encoding: 'utf8',
    });
    return requestLog(log)
      .filter(
        ({ method, url }) =>
          method === 'POST' && /\/issues\/\d+\/comments$/.test(url),
      )
      .map(({ url, body }) => ({
        target: url.replace(/.*\/issues\//, ''),
        body: String(JSON.parse(body).body),
      }));
  };

  /** The comment lands on PR #40 rather than the issue, and counts as a change there, so tf restarts the PR's agent (#1668). */
  test('Claiming an issue whose agent is done and whose PR is open comments on the PR, so tf restarts its agent', async () => {
    const comments = await claimWith('claim/pull-request', {
      state: 'complete',
      tries: 1,
    });
    expect(comments.map(({ target }) => target)).toEqual(['40/comments']);
    expect(comments[0]?.body).not.toContain(TF_MARKER);
  }, 60_000);

  /** A working agent needs no nudge, so claiming posts nothing on its PR. */
  test('Claiming an issue whose agent is working posts nothing on its open PR', async () => {
    expect(
      await claimWith('claim/pull-request', { state: 'working', tries: 1 }),
    ).toEqual([]);
  }, 60_000);
});

/**
 * A new comment on a pull request starts an agent on it, so review left on a pull request gets acted on without anyone
 * asking (#2377). The spec reads from `tf run`'s output which agents tf asks its mod to start.
 */
describe('agent-lifecycle/agent-starts/pull-request-comment', () => {
  // `fix-widget` on origin, one commit past main, as a fetch would leave it: tf makes the pull request's worktree on it.
  const fetchedBranch = (cwd: string) => {
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
        { cwd, encoding: 'utf8' },
      ).trim();
    git(
      'update-ref',
      'refs/remotes/origin/fix-widget',
      git(
        'commit-tree',
        'origin/main^{tree}',
        '-p',
        'origin/main',
        '-m',
        'fix-widget',
      ),
    );
  };

  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  /**
   * Pull request #95 from `fix-widget` has a comment from Kevin newer than its head commit, and tf has not acted on it
   * since. tf starts the pull request's agent in the branch's worktree, with a task that carries the comment.
   */
  test('A new comment on a pull request starts an agent on it', async () => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    fetchedBranch(cwd);
    const { requests, tf } = await runTf({
      fixture: 'agent-starts/commented-pr',
      log,
      cwd,
      env: { ...EVERY, GH_TOKEN: 'gho_pr_comment' },
    });
    const started = () => requests().filter(({ kind }) => kind !== 'stop');
    await vi.waitFor(
      () =>
        expect([...new Set(started().map(({ name }) => name))]).toEqual([
          'pr #95',
        ]),
      { timeout: 20_000, interval: 200 },
    );
    expect(started()[0]?.dir).toBe(`${cwd}/.worktrees/fix-widget`);
    expect(tf('prompt', 'pr', '95')).toContain(
      'Please also handle a null input.',
    );
  }, 60_000);
});

/**
 * A culprit's agent task must not tell it that every failure in its train run is its to fix. A failure that also fails
 * on main's tested head belongs to tf's failing-main fixer, and AGENTS.md says to keep to your own change. The issue-3211
 * agent followed the old task and fixed main's broken spec in its pull request, duplicating the fixer's (#3486). Driven
 * through `tf run` against a local origin and fixture GitHub, with the spec answering agent starts as the mod would.
 */
describe('merging/train/culprit-prompt-main-failures', () => {
  /**
   * A lone pull request's fix train fails, which names it the culprit. Its agent's task carries the run, and says that a
   * failure main's tested head also has is not the culprit's to fix (#3486).
   */
  test("A culprit's agent task leaves failures main also has to main's fixer", async () => {
    const { checkout, author, heads } = await repos_3([12]);
    const fix = buildBranch(author, 'split-40-a', [12], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      { number: 41, ref: 'split-40-a', sha: fix, autoMerge: true },
    ]);
    fixture.runs(fix, trainRun(900, fix, 'failure'));
    const loop = await runLoop_3(checkout, fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(12), { timeout: 30_000 }).toBe(1);
    const prompt = await loop.prompt(12);
    expect(prompt).not.toContain('Every failure below is yours to fix');
    expect(prompt).toContain(
      "A failure that also fails on main's tested head is not yours to fix",
    );
  }, 90_000);
});

/**
 * A culprit's agent must start with the failed train run that named it, even when main moves between the tick that
 * named it and the start of its agent. #2189 lost its failures that way: its agent only merged main, pushed, and the
 * pull request rode the next train with the failure unfixed (#2211). Driven through `tf run` against a local origin
 * and fixture GitHub, with the spec answering agent starts as the mod would (#2370).
 */
describe('merging/train/culprit-prompt-main-moved', () => {
  /**
   * The tick names the pull request the culprit and asks for its agent. Main moves before the agent's task is read, as
   * another train lands. The task must still carry the failed run, or the agent has nothing to fix (#2211).
   */
  test("A culprit's agent task carries its failed train run though main moved after it was named", async () => {
    const { author, checkout, heads } = await repos_4([12]);
    const fix = buildBranch(author, 'split-40-a', [12], heads);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      { number: 41, ref: 'split-40-a', sha: fix, autoMerge: true },
    ]);
    fixture.runs(fix, trainRun(900, fix, 'failure'));
    const loop = await runLoop_4(checkout, fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(12), { timeout: 30_000 }).toBe(1);
    landOnMain_4(author);
    const prompt = await loop.prompt(12);
    expect(prompt).toContain(`https://github.com/${repo}/actions/runs/900`);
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

  // Run `id` at `sha` as tf keeps it in the checkout, with its failed job's annotation, which tf reads from there (#3394).
  const storeFailedRun = (checkout: string, id: number, sha: string) => {
    const dir = path.join(checkout, '.twilightfactory', 'runs');
    mkdirSync(dir, { recursive: true });
    const job = {
      id: 70,
      name: 'test (1)',
      status: 'completed',
      conclusion: 'failure',
      startedAt: '',
      completedAt: '',
      step: 'Run tests',
      annotations: ['expected 1 to be 2'],
    };
    const run = {
      id,
      workflow: 'train-tests.yml',
      branch: 'train',
      sha,
      status: 'completed',
      conclusion: 'failure',
      attempt: 1,
      jobs: [job],
    };
    writeFileSync(
      path.join(dir, `${id}.json`),
      `${JSON.stringify(run, null, 2)}\n`,
    );
  };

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
   * A train of one names its pull request as the culprit. Its agent starts once, and its task links the failed run and
   * carries its failure messages, so it can fix the right thing without reading GitHub itself. The failed job's annotation
   * comes from tf's copy of the run (#3394).
   */
  test("Under merge = train, a failed one-member train starts its pull request's agent once, whose task carries the failure", async () => {
    const { checkout, fixture, train } = await failedTrain([12], 7);
    fixture.failedJob(7);
    storeFailedRun(checkout, 7, train);
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(12), { timeout: 30_000 }).toBe(1);
    const ticks = loop.ticks();
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(ticks + 4);
    expect(loop.starts(12)).toBe(1);
    expect(loop.output()).toMatch(/^agent: start \{"kind":"pr","number":12,/m);
    const prompt = await loop.prompt(12);
    expect(prompt).toContain(`https://github.com/${repo}/actions/runs/7`);
    expect(prompt).toContain('  - expected 1 to be 2');
  }, 90_000);

  /**
   * A tf comment from before the failed run answered an older failure, so the new run still starts the culprit's agent
   * (#2048).
   */
  test('Under merge = train, a culprit whose last tf comment predates the failed run starts its agent', async () => {
    const { fixture } = await failedTrain([12]);
    fixture.tfComment(12, '2026-12-01T12:00:00Z');
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(12), { timeout: 30_000 }).toBe(1);
  }, 90_000);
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
    const main = landOnMain_6(setup.author);
    fixture.mainHead(main);
    return { ...setup, failed, fixture, main };
  };

  /** The same fix train names #12 the culprit with its failed run, so the pull request's agent starts with it. */
  test("Under merge = train, a failed one-member fix train behind main starts its pull request's agent with the failed run", async () => {
    const { fixture } = await failedBehindMain();
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(12), { timeout: 30_000 }).toBe(1);
    expect(await loop.prompt(12)).toContain(
      `https://github.com/${repo}/actions/runs/900`,
    );
  }, 90_000);
});

/**
 * A culprit's agent gets each failed job's annotations, which tell a test failure from a timeout, a cancel or a lost
 * runner. tf reads them from its local copy of every run under `.twilightfactory/runs/`, not from GitHub: every GitHub
 * read comes from that copy, and gh only keeps it current (#3273, #3394).
 */
describe('merging/trains/culprit-annotations', () => {
  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  type Loop = Awaited<ReturnType<typeof runTf>>;

  // The agents `tf run` asked its mod to start, by name, and the task `tf prompt` gives one.
  const names = (agents: Loop) => [
    ...new Set(
      agents
        .requests()
        .flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])),
    ),
  ];
  const taskOf = (agents: Loop, name: string) => {
    const [kind = '', number = ''] = name.split(' #');
    return agents.tf('prompt', kind, number);
  };

  const at = `repos/${repo_7}`;
  const RUN = 7;
  const JOB = 70;
  const ANNOTATION = 'The runner has received a shutdown signal.';

  // Each pull request's branch on origin, so tf can make its agent's worktree on it.
  const pushBranches = (cwd: string, heads: Map<number, string>) => {
    for (const [pull, head] of heads) {
      git_7(
        cwd,
        'push',
        '-q',
        '--force',
        'origin',
        `${head}:refs/heads/issue-${pull}`,
      );
    }
  };

  // What the culprit's task reads of each pull request, and the failed run's one failed job as GitHub lists it. GitHub
  // serves no annotations for the job: only tf's copy has them.
  const githubFiles = (heads: Map<number, string>) => ({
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
            ...listed(number, `issue-${number}`, sha),
            mergeable: true,
            mergeable_state: 'clean',
          },
        ],
      ]),
    ),
    [`${at}/actions/runs/${RUN}/jobs.json`]: {
      total_count: 1,
      jobs: [
        {
          id: JOB,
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
    [`${at}/actions/jobs/${JOB}/logs.json`]:
      '##[group]Run tests\n##[error]Process completed with exit code 1.',
  });

  // The failed train run as tf keeps it in the checkout, with its failed job's annotations.
  const storeRun = (cwd: string, sha: string) => {
    const dir = path.join(cwd, '.twilightfactory', 'runs');
    mkdirSync(dir, { recursive: true });
    const run = {
      id: RUN,
      workflow: 'train-tests.yml',
      name: 'Train tests',
      title: 'Train',
      event: 'pull_request',
      branch: 'train',
      sha,
      status: 'completed',
      conclusion: 'failure',
      attempt: 1,
      pullRequests: [],
      createdAt: '2099-01-01T00:50:00Z',
      startedAt: '2099-01-01T00:50:00Z',
      updatedAt: '2099-01-01T01:00:00Z',
      url: `https://github.com/${repo_7}/actions/runs/${RUN}`,
      jobs: [
        {
          id: JOB,
          name: 'Train tests',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2099-01-01T00:50:00Z',
          completedAt: '2099-01-01T01:00:00Z',
          step: 'Run tests',
          failures: [],
          annotations: [ANNOTATION],
        },
      ],
    };
    writeFileSync(
      path.join(dir, `${RUN}.json`),
      `${JSON.stringify(run, null, 2)}\n`,
    );
  };

  /** Where a culprit's task gets its failed jobs' annotations (#3394). */
  describe("A culprit's task reads its failed jobs' annotations from tf's copy of the run", () => {
    /**
     * Train #40 of #12 alone failed. tf's copy of the run holds the failed job's annotation; GitHub serves none for it. The
     * culprit's agent gets the annotation under its failed job, so it can tell a lost runner from a broken test without
     * reading GitHub (#3394).
     */
    test("It lists the failed job's annotation from the local copy in the culprit's task", async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      const train = pushTrain(cwd, main, heads);
      pushBranches(cwd, heads);
      storeRun(cwd, train);
      const { log } = await wiremockRequests();
      const dir = fixture_7(heads, {
        train,
        failed: '2099-01-01T01:00:00Z',
        files: githubFiles(heads),
      });
      const agents = await runTf({
        fixture: dir,
        log,
        cwd,
        env: { ...env_7, ...EVERY, GH_TOKEN: 'gho_culprit_annotations' },
      });

      await vi.waitFor(() => expect(names(agents)).toEqual(['pr #12']), {
        timeout: 20_000,
        interval: 200,
      });
      expect(await pushed(origin, 'culprit-12')).toBe(train);
      expect(taskOf(agents, names(agents)[0] ?? '')).toContain(
        `  - ${ANNOTATION}`,
      );
    }, 60_000);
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
  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  type Loop = Awaited<ReturnType<typeof runTf>>;

  // The agents `tf run` asked its mod to start, by name, and the task `tf prompt` gives one.
  const names = (agents: Loop) => [
    ...new Set(
      agents
        .requests()
        .flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])),
    ),
  ];
  const taskOf = (agents: Loop, name: string) => {
    const [kind = '', number = ''] = name.split(' #');
    return agents.tf('prompt', kind, number);
  };

  const at = `repos/${repo_8}`;

  // Each pull request's branch on origin, so tf can make its agent's worktree on it.
  const pushBranches = (cwd: string, heads: Map<number, string>) => {
    for (const [pull, head] of heads) {
      git_8(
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
            ...listed(number, `issue-${number}`, sha),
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

  // A pane spec's failure: its assertion, then the captured screen, whose last rows show the cause (#3356).
  const SCREEN = Array.from(
    { length: 30 },
    (_, row) => `screen row ${row + 1}`,
  );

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

  const runUrl = (run: number) =>
    `https://github.com/${repo_8}/actions/runs/${run}`;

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

  const runsOn = (sha: string) => (url: URL) =>
    url.pathname.endsWith('/actions/workflows/train-tests.yml/runs') &&
    url.searchParams.get('head_sha') === sha;

  /** The culprit of a failed train, from naming it to its agent's task and its ride on a later train (#2379). */
  describe('A failed train names its culprit and sends it back to its agent', () => {
    /**
     * A train with only #12 on it failed its tests. tf names #12 the culprit and starts its pull request's agent, whose task
     * carries the failed run: its URL, the head it failed at, and the failing test with its error, read from the run's
     * failed job. Without them the agent has nothing to fix, and the pull request rides the next train with the failure in
     * it (#1805, #2211).
     */
    test("It starts the culprit's agent with the failed train run, its failing test and that test's error", async () => {
      const { cwd, origin, main, heads } = await trainRepo([12]);
      const train = pushTrain(cwd, main, heads);
      pushBranches(cwd, heads);
      const { log } = await wiremockRequests();
      const dir = fixture_8(heads, {
        train,
        failed: '2099-01-01T01:00:00Z',
        files: { ...pullFiles(heads), ...failedJobFiles(7) },
      });
      const agents = await runTf({
        fixture: dir,
        log,
        cwd,
        env: { ...env_8, ...EVERY, GH_TOKEN: 'gho_culprit_task' },
      });

      await vi.waitFor(() => expect(names(agents)).toEqual(['pr #12']), {
        timeout: 20_000,
        interval: 200,
      });
      expect(agents.requests().find(({ name }) => name === 'pr #12')?.dir).toBe(
        `${cwd}/.worktrees/issue-12`,
      );
      const task = taskOf(agents, 'pr #12');
      expect(task).toContain(runUrl(7));
      expect(task).toContain(train);
      expect(task).toContain(FAILING_TEST);
      expect(task).toContain(FAILURE);
      expect(await pushed(origin, 'culprit-12')).toBe(train);
    }, 60_000);

    /**
     * A pane spec's failure carries the captured screen, and the rows that show why it failed are often the last ones. The
     * culprit's agent gets the whole message, every row of it, so it can fix a flake at its root rather than guess (#3356).
     */
    test("It gives the culprit's agent the failing test's whole message, not just its first lines", async () => {
      const { cwd, main, heads } = await trainRepo([12]);
      const train = pushTrain(cwd, main, heads);
      pushBranches(cwd, heads);
      const { log } = await wiremockRequests();
      const dir = fixture_8(heads, {
        train,
        failed: '2099-01-01T01:00:00Z',
        files: {
          ...pullFiles(heads),
          ...failedJobFiles(7, [FAILURE, ...SCREEN]),
        },
      });
      const agents = await runTf({
        fixture: dir,
        log,
        cwd,
        env: { ...env_8, ...EVERY, GH_TOKEN: 'gho_culprit_message' },
      });

      await vi.waitFor(() => expect(names(agents)).toEqual(['pr #12']), {
        timeout: 20_000,
        interval: 200,
      });
      for (const row of SCREEN) {
        expect(taskOf(agents, names(agents)[0] ?? '')).toContain(row);
      }
    }, 60_000);

    /**
     * Train #40 of #12 and #15 failed and was split into `split-40-a` and `split-40-b`, and the runs came back mixed:
     * #12's half passed and #15's failed, as when #15 broke something or a flaky spec hit only that run. The half that
     * passed is left to land on its own auto-merge: tf doesn't rebuild it, test it again or close it. #15, alone on the
     * failed half, is the culprit, and only its agent starts, with its own half's run (#1805, #1856).
     */
    test('It leaves a passing fix train to land and sends only the lone pull request of the failing one to its agent', async () => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const [head12, head15] = [heads.get(12) ?? '', heads.get(15) ?? ''];
      const passing = pushTrain(
        cwd,
        main,
        new Map([[12, head12]]),
        'split-40-a',
      );
      const failing = pushTrain(
        cwd,
        main,
        new Map([[15, head15]]),
        'split-40-b',
      );
      pushBranches(cwd, heads);
      const { log } = await wiremockRequests();
      const dir = fixture_8(heads, {
        fixTrains: [
          { number: 41, branch: 'split-40-a', sha: passing },
          { number: 42, branch: 'split-40-b', sha: failing },
        ],
        runs: {
          [passing]: {
            status: 'completed',
            conclusion: 'success',
            id: 8,
            branch: 'split-40-a',
          },
          [failing]: {
            status: 'completed',
            conclusion: 'failure',
            id: 9,
            branch: 'split-40-b',
          },
        },
        files: { ...pullFiles(heads), ...failedJobFiles(9) },
      });
      const agents = await runTf({
        fixture: dir,
        log,
        cwd,
        env: { ...env_8, ...EVERY, GH_TOKEN: 'gho_culprit_flaky' },
      });

      await vi.waitFor(() => expect(names(agents)).toEqual(['pr #15']), {
        timeout: 20_000,
        interval: 200,
      });
      expect(taskOf(agents, names(agents)[0] ?? '')).toContain(runUrl(9));
      expect(taskOf(agents, names(agents)[0] ?? '')).not.toContain(runUrl(8));

      await ticked(log, runsOn(passing));
      expect(names(agents)).toEqual(['pr #15']);
      expect(branch(origin, 'split-40-a')).toBe(passing);
      expect(branch(origin, 'split-40-b')).toBe(failing);
      expect(branch(origin, 'train')).toBe('');
      expect(opened(log)).toEqual([]);
      expect(closedPulls(log)).toEqual([]);
    }, 60_000);
  });
});

/**
 * How a failed train splits, from the outside (#2401): tf started with `merge = "train"` on a repo whose origin is a
 * local bare repo, and watched only through what it pushes there, what it sends GitHub and which agents it starts.
 * Each half of a failed batch is tested on its own, and a half that fails splits again until one pull request is left,
 * the culprit. No spec here imports tf's code, as #2367 asks.
 */
describe('merging/trains/train-split', () => {
  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  type Loop = Awaited<ReturnType<typeof runTf>>;

  // The agents `tf run` asked its mod to start, by name, and the task `tf prompt` gives one.
  const names = (agents: Loop) => [
    ...new Set(
      agents
        .requests()
        .flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])),
    ),
  ];
  const taskOf = (agents: Loop, name: string) => {
    const [kind = '', number = ''] = name.split(' #');
    return agents.tf('prompt', kind, number);
  };

  /** A failed train or fix train narrowing down to its culprit (#2401). */
  describe('A failed train splits', () => {
    /**
     * A fix train whose run failed with one pull request on it names that one the culprit (#2401): tf starts the pull
     * request's agent, and its task carries the failed run, so the agent knows what to fix. `tf run`'s output
     * shows from outside which agents tf starts.
     */
    test('It names the lone pull request of a failed fix train the culprit and starts its agent with the failed run', async () => {
      const { cwd, main, heads } = await trainRepo_9([15]);
      git_9(
        cwd,
        'push',
        '-q',
        'origin',
        `${heads.get(15)}:refs/heads/issue-15`,
      );
      const fixTrain = pushFixTrain(cwd, main, heads, [15], 'split-39-b');
      const at = `repos/${repo_9}`;
      const extra = {
        [`${at}/pulls/15.json`]: listed_9(15, 'issue-15', heads.get(15) ?? ''),
        'graphql#PullRequestDetails.json': {
          data: {
            repository: {
              pr15: {
                number: 15,
                title: 'Pull request 15',
                body: '',
                closingIssuesReferences: { nodes: [] },
              },
            },
          },
        },
        // The head commit's date stands for tf's last push, from before the failed run.
        [`${at}/commits/${heads.get(15)}.json`]: {
          sha: heads.get(15),
          commit: { committer: { date: '2099-01-01T00:00:00Z' } },
        },
        [`${at}/actions/runs/40/jobs.json`]: { total_count: 0, jobs: [] },
        [`${at}/issues.json`]: [],
        [`${at}/issues/comments.json`]: [],
      };
      const { log } = await wiremockRequests();
      const agents = await runTf({
        fixture: fixture_9(heads, {
          fixTrains: [{ number: 40, ...fixTrain }],
          extra,
        }),
        log,
        cwd,
        env: { ...EVERY, GH_TOKEN: env_9.GH_TOKEN },
      });

      await vi.waitFor(() => expect(names(agents)).toContain('pr #15'), {
        timeout: 30_000,
        interval: 200,
      });
      expect(taskOf(agents, 'pr #15')).toContain(
        `https://github.com/${repo_9}/actions/runs/40`,
      );
    }, 60_000);
  });
});

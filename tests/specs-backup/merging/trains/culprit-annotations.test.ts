/**
 * A culprit's agent gets each failed job's annotations, which tell a test failure from a timeout, a cancel or a lost
 * runner. tf reads them from its local copy of every run under `.twilightfactory/runs/`, not from GitHub: every GitHub
 * read comes from that copy, and gh only keeps it current (#3273, #3394).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { env, fixture, git, listed, pushed, pushTrain, repo, trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { runTf } from '../../../utils/tf.ts';
import { wiremockRequests } from '../../../utils/wiremock.ts';

const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

type Loop = Awaited<ReturnType<typeof runTf>>;

// The agents `tf run` asked its mod to start, by name, and the task `tf prompt` gives one.
const names = (agents: Loop) => [...new Set(agents.requests().flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])))];
const taskOf = (agents: Loop, name: string) => {
  const [kind = '', number = ''] = name.split(' #');
  return agents.tf('prompt', kind, number);
};

const at = `repos/${repo}`;
const RUN = 7;
const JOB = 70;
const ANNOTATION = 'The runner has received a shutdown signal.';

// Each pull request's branch on origin, so tf can make its agent's worktree on it.
const pushBranches = (cwd: string, heads: Map<number, string>) => {
  for (const [pull, head] of heads) {
    git(cwd, 'push', '-q', '--force', 'origin', `${head}:refs/heads/issue-${pull}`);
  }
};

// What the culprit's task reads of each pull request, and the failed run's one failed job as GitHub lists it. GitHub
// serves no annotations for the job: only tf's copy has them.
const githubFiles = (heads: Map<number, string>) => ({
  [`${at}/issues.json`]: [],
  [`${at}/issues/comments.json`]: [],
  [`${at}/actions/workflows/tests.yml/runs.json`]: { total_count: 0, workflow_runs: [] },
  ...Object.fromEntries(
    [...heads].flatMap(([number, sha]) => [
      [`${at}/commits/${sha}.json`, { sha, commit: { committer: { date: '2026-12-01T00:00:00Z' } } }],
      [`${at}/pulls/${number}.json`, { ...listed(number, `issue-${number}`, sha), mergeable: true, mergeable_state: 'clean' }],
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
          { name: 'Set up job', status: 'completed', conclusion: 'success', number: 1 },
          { name: 'Run tests', status: 'completed', conclusion: 'failure', number: 2 },
        ],
      },
    ],
  },
  [`${at}/actions/jobs/${JOB}/logs.json`]: '##[group]Run tests\n##[error]Process completed with exit code 1.',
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
    url: `https://github.com/${repo}/actions/runs/${RUN}`,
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
  writeFileSync(path.join(dir, `${RUN}.json`), `${JSON.stringify(run, null, 2)}\n`);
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
    const dir = fixture(heads, { train, failed: '2099-01-01T01:00:00Z', files: githubFiles(heads) });
    const agents = await runTf({ fixture: dir, log, cwd, env: { ...env, ...EVERY, GH_TOKEN: 'gho_culprit_annotations' } });

    await vi.waitFor(() => expect(names(agents)).toEqual(['pr #12']), { timeout: 20_000, interval: 200 });
    expect(await pushed(origin, 'culprit-12')).toBe(train);
    expect(taskOf(agents, names(agents)[0] ?? '')).toContain(`  - ${ANNOTATION}`);
  }, 60_000);
});

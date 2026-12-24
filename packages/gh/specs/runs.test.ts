/** The sync writes each Actions run to `runs/<id>.json`, with its jobs once it completes, and the logs it read to `job-logs/`. */
import { afterEach, describe, expect, test } from 'vitest';
import { github, run } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const now = () => new Date().toISOString();

const job = (id: number, fields: Record<string, unknown> = {}) => ({
  id,
  name: 'tests',
  status: 'completed',
  conclusion: 'success',
  started_at: '2026-12-14T00:00:00Z',
  completed_at: '2026-12-14T00:05:00Z',
  steps: [],
  ...fields,
});

const FAILED_LOG = [
  '2026-12-14T00:01:00.0000000Z FAIL tests/a.test.ts > pane > It draws',
  '2026-12-14T00:01:00.0000000Z AssertionError: expected 1 to be 2',
  '2026-12-14T00:01:00.0000000Z ❯ tests/a.test.ts:3:1',
  '2026-12-14T00:01:01.0000000Z ##[error]Process completed with exit code 1.',
].join('\n');

// biome-ignore lint/security/noSecrets: a job log line, not a secret.
const SETUP_LOG = ['##[group]Install', 'Error: pnpm install failed', '##[error]Process completed with exit code 1.'].join('\n');
const FLAKY_LOG = ['FLAKY tests/b.test.ts > It waits', 'Timeout', '⎯⎯⎯'].join('\n');

/** Runs are what the system and train machines decide on; each has its own file. */
describe('runs', () => {
  /** A run's file names its workflow by file name, as tf's tables query it. */
  test('It writes each listed run', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', {
      body: { workflow_runs: [run(5, { status: 'in_progress', conclusion: null, pull_requests: [{ number: 7 }], updated_at: now() })] },
    });
    await gh.start().cycle();
    expect(await gh.file('runs/5.json')).toMatchObject({
      id: 5,
      workflow: 'tests.yml',
      name: 'Tests',
      branch: 'main',
      sha: 'main1',
      status: 'in_progress',
      conclusion: null,
      attempt: 1,
      pullRequests: [7],
    });
    expect(await gh.text('runs/.gitignore')).toBe('*\n');
  });

  /** A failed job carries its failed step, annotations and failing tests, which tf hands its fixer. */
  test('It writes a failed run with its failing tests from the job log', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', { body: { workflow_runs: [run(6, { conclusion: 'failure', head_sha: 'old1', updated_at: now() })] } });
    await gh.rest('GET', '/actions/runs/6/jobs.*', {
      body: {
        jobs: [
          job(60, {
            conclusion: 'failure',
            steps: [
              { name: 'Set up', conclusion: 'success' },
              { name: 'Run tests', conclusion: 'failure' },
            ],
          }),
        ],
      },
    });
    await gh.rest('GET', '/check-runs/60/annotations.*', { body: [{ message: 'Process completed with exit code 1.' }] });
    await gh.rest('GET', '/actions/jobs/60/logs', { text: FAILED_LOG });
    await gh.start().cycle();
    expect((await gh.file<{ jobs: unknown[] }>('runs/6.json'))?.jobs).toEqual([
      {
        id: 60,
        name: 'tests',
        status: 'completed',
        conclusion: 'failure',
        startedAt: '2026-12-14T00:00:00Z',
        completedAt: '2026-12-14T00:05:00Z',
        step: 'Run tests',
        annotations: ['Process completed with exit code 1.'],
        failures: [{ test: 'tests/a.test.ts > pane > It draws', message: 'AssertionError: expected 1 to be 2\n❯ tests/a.test.ts:3:1' }],
      },
    ]);
    expect(await gh.text('job-logs/60.log')).toBe(FAILED_LOG);
  });

  /** A setup step that failed before the tests ran has an error line instead of failing tests. */
  test('It writes the error line of a job that failed before its tests', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', { body: { workflow_runs: [run(7, { conclusion: 'failure', head_sha: 'old1', updated_at: now() })] } });
    await gh.rest('GET', '/actions/runs/7/jobs.*', {
      body: {
        jobs: [
          job(70, {
            conclusion: 'failure',
            steps: [
              { name: 'Install', conclusion: 'failure' },
              { name: 'Test', conclusion: 'skipped' },
            ],
          }),
        ],
      },
    });
    await gh.rest('GET', '/actions/jobs/70/logs', { text: SETUP_LOG });
    await gh.start().cycle();
    expect((await gh.file<{ jobs: Record<string, unknown>[] }>('runs/7.json'))?.jobs[0]).toMatchObject({
      step: 'Install',
      error: 'Error: pnpm install failed',
    });
  });

  /** A passed train names the tests that only passed on a retry, so tf can file them as flaky. */
  test('It writes the flaky tests of a passed train', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', {
      body: { workflow_runs: [run(8, { path: '.github/workflows/train-tests.yml', head_branch: 'train', updated_at: now() })] },
    });
    await gh.rest('GET', '/actions/runs/8/jobs.*', { body: { jobs: [job(80)] } });
    await gh.rest('GET', '/actions/jobs/80/logs', { text: FLAKY_LOG });
    await gh.start().cycle();
    expect((await gh.file<{ jobs: Record<string, unknown>[] }>('runs/8.json'))?.jobs[0]).toMatchObject({
      conclusion: 'success',
      flaky: [{ test: 'tests/b.test.ts > It waits', message: 'Timeout' }],
    });
  });

  /** A run seen in progress gets its jobs once it completes, however long it took. */
  test('It reads the jobs of a run it saw running once it completes', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', {
      body: { workflow_runs: [run(10, { status: 'in_progress', conclusion: null, updated_at: '2026-01-01T00:00:00Z' })] },
    });
    await gh.rest('GET', '/actions/runs/10/jobs.*', { body: { jobs: [job(100)] } });
    const sync = gh.start();
    await sync.cycle();
    await gh.rest('GET', '/actions/runs\\?.*', { body: { workflow_runs: [run(10, { updated_at: '2026-01-01T00:00:00Z' })] } });
    await sync.cycle();
    expect((await gh.file<{ jobs: { id: number }[] }>('runs/10.json'))?.jobs.map(({ id }) => id)).toEqual([100]);
  });

  /** A completed run's jobs never change, so they're read once and kept. */
  test('It reads a completed run’s jobs once', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', { body: { workflow_runs: [run(11, { updated_at: now() })] } });
    await gh.rest('GET', '/actions/runs/11/jobs.*', { body: { jobs: [job(110)] } });
    const sync = gh.start();
    await sync.cycle();
    await sync.cycle();
    expect((await gh.requests()).filter(request => request.url.includes('/runs/11/jobs'))).toHaveLength(1);
  });

  /** The trains tab says what a running train is doing and links its job, so the step it is in follows each read (#2574, #2724, #3396). */
  test('It writes the step a running train is in, and the next one after it', async () => {
    gh = await github();
    const inStep = (name: string) => ({
      body: {
        jobs: [
          job(130, {
            status: 'in_progress',
            conclusion: null,
            completed_at: null,
            steps: [
              { name: 'Set up job', status: 'completed', conclusion: 'success' },
              { name, status: 'in_progress', conclusion: null },
            ],
          }),
        ],
      },
    });
    await gh.rest('GET', '/actions/runs\\?.*', {
      body: { workflow_runs: [run(13, { path: '.github/workflows/train-tests.yml', head_branch: 'train', status: 'in_progress', conclusion: null })] },
    });
    await gh.rest('GET', '/actions/runs/13/jobs.*', inStep('Specs'));
    const jobs = async () => (await gh.file<{ jobs?: { id: number; status: string; step?: string }[] }>('runs/13.json'))?.jobs;
    const sync = gh.start();
    await sync.cycle();
    expect(await jobs()).toMatchObject([{ id: 130, status: 'in_progress', step: 'Specs' }]);
    await gh.rest('GET', '/actions/runs/13/jobs.*', inStep('Timing budgets'));
    await sync.cycle();
    expect(await jobs()).toMatchObject([{ id: 130, status: 'in_progress', step: 'Timing budgets' }]);
  });

  /** A running run's progress comes from its commit's check runs, which the pane shows. */
  test('It writes the check runs of a run in progress', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', { body: { workflow_runs: [run(12, { status: 'in_progress', conclusion: null, head_sha: 'live1' })] } });
    await gh.rest('GET', '/commits/live1/check-runs.*', {
      body: { check_runs: [{ id: 120, name: 'tests', status: 'in_progress', conclusion: null, output: { title: '3 of 9', summary: null } }] },
    });
    await gh.start().cycle();
    expect(await gh.file('check-runs/live1.json')).toEqual({
      sha: 'live1',
      checkRuns: [{ id: 120, name: 'tests', status: 'in_progress', conclusion: null, title: '3 of 9', summary: null }],
    });
  });
});

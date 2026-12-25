/**
 * A scheduled agent that asks for runs gets them in its worktree under `.state/runs/`, with their jobs and job logs, so
 * an agent with no `gh` can read timings and failures (#1564, #2370). They come from the sync's copy of GitHub (#3393,
 * #3396): tf reads no runs, jobs or logs itself.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { agentsOnMain } from '../../../utils/scheduled.ts';
import { mainRun } from '../../../utils/store.ts';
import {
  startTrain,
  warmTrain,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
// Fires once a year, so a new agent is due.
const YEARLY = '0 0 1 1 *';

const job = (id: number, name: string) => ({
  id,
  name,
  status: 'completed',
  conclusion: 'success',
  startedAt: '2026-12-14T00:00:00Z',
  completedAt: '2026-12-14T00:04:00Z',
});

// Before each test, tf waits in a checkout with one agent, `name`, in agents/ on origin/main. What this gives puts
// `files` in its store, and resolves once the agent's run has started, with a reader of its worktree's `.state/`.
const agentWith = (name: string, config: object) => {
  warmTrain(repo, {
    onMain: agentsOnMain({ [name]: { cron: YEARLY, ...config } }),
  });
  return (files: Record<string, unknown>) => runOf(name, files);
};

const runOf = async (name: string, files: Record<string, unknown>) => {
  const checkout = await trainCheckout(repo, []);
  await startTrain(checkout, { ...trainStore(checkout, []), ...files });
  const state = path.join(
    checkout.cwd,
    '.worktrees',
    `agent-${name}`,
    '.state',
  );
  await until(() => existsSync(path.join(state, 'scheduled', 'agent.json')));
  return {
    started: existsSync(path.join(state, 'scheduled', 'agent.json')),
    has: (file: string) => existsSync(path.join(state, 'runs', file)),
    read: (file: string) =>
      readFileSync(path.join(state, 'runs', file), 'utf8'),
  };
};

/** Under trains main gets few runs, so an agent can ask for the Train tests runs of train and the other trains (#2087, #2539). */
describe('An agent that asks for train runs', () => {
  const agentRun = agentWith('tests-speed', { runs: 2, trains: true });

  /**
   * runs.json lists the newest finished, tested runs of the trains, each with its branch, and a jobs.json and a log per
   * job beside each. A train still testing, a feeder's run and a skipped one are left out. One that hit its job's time
   * limit counts as tested, though GitHub calls it cancelled, as a hung test is what such an agent looks for.
   */
  test('It gets the newest train runs, their jobs and logs from the store', async () => {
    const run = await agentRun({
      'runs/4.json': trainRun(repo, 4, 'train', 'a4', {
        conclusion: 'failure',
        jobs: [job(40, 'tests')],
      }),
      'runs/5.json': trainRun(repo, 5, 'train', 'a5', {
        conclusion: 'cancelled',
        jobs: [
          {
            ...job(50, 'tests'),
            conclusion: 'cancelled',
            annotations: [
              'The job has exceeded the maximum execution time of 5m0s',
            ],
          },
        ],
      }),
      'runs/6.json': trainRun(repo, 6, 'fix-widget', 'a6', {
        jobs: [job(60, 'tests')],
      }),
      'runs/7.json': trainRun(repo, 7, 'split-3-a', 'a7', {
        jobs: [job(70, 'tests')],
      }),
      'runs/8.json': trainRun(repo, 8, 'train', 'a8', {
        conclusion: 'skipped',
      }),
      'runs/9.json': trainRun(repo, 9, 'train', 'a9', {
        status: 'in_progress',
        conclusion: null,
      }),
      'job-logs/50.log': 'train 5 log',
      'job-logs/70.log': 'tf start-up in ms: first status 300',
    });
    expect(JSON.parse(run.read('runs.json'))).toMatchObject([
      { id: 7, headSha: 'a7', headBranch: 'split-3-a', conclusion: 'success' },
      { id: 5, headSha: 'a5', headBranch: 'train', conclusion: 'timed_out' },
    ]);
    expect(JSON.parse(run.read('7/jobs.json'))).toMatchObject([
      {
        id: 70,
        name: 'tests',
        startedAt: '2026-12-14T00:00:00Z',
        completedAt: '2026-12-14T00:04:00Z',
      },
    ]);
    expect(run.read('7/70.log')).toContain('tf start-up in ms:');
    expect(run.read('5/50.log')).toBe('train 5 log');
  });

  /** With no train runs in the store, runs.json is an empty list and the run still starts: an empty history is not an error. */
  test('It starts with an empty list when there are no runs', async () => {
    const run = await agentRun({});
    expect(run.started).toBe(true);
    expect(JSON.parse(run.read('runs.json'))).toEqual([]);
  });
});

/** By default an agent that asks for runs reads main's tests.yml runs (#1564). */
describe('An agent that asks for runs', () => {
  const agentRun = agentWith('tests-speed', { runs: 2 });

  /** It gets main's newest runs of tests.yml, newest first, and none of other workflows or branches. */
  test('It gets main’s newest tests runs', async () => {
    const run = await agentRun({
      'runs/1.json': mainRun(1, 'b1', { jobs: [job(10, 'tests')] }),
      'runs/2.json': mainRun(2, 'b2', {
        conclusion: 'failure',
        jobs: [job(20, 'tests')],
      }),
      'runs/3.json': mainRun(3, 'b3', { branch: 'fix-widget' }),
      'runs/4.json': mainRun(4, 'b4', { workflow: 'flaky.yml' }),
      'runs/5.json': mainRun(5, 'b5', { jobs: [job(50, 'budget')] }),
      'job-logs/50.log': 'budget log',
    });
    expect(
      JSON.parse(run.read('runs.json')).map(({ id }: { id: number }) => id),
    ).toEqual([5, 2]);
    expect(run.read('5/50.log')).toBe('budget log');
    expect(run.read('2/20.log')).toBe('');
  });
});

/** An agent can name the workflow whose runs it reads (#1682). */
describe('An agent that names a workflow', () => {
  const agentRun = agentWith('tests-flaky', { runs: 1, workflow: 'flaky.yml' });

  /** With `workflow` set, it gets that workflow's runs, so the tests-flaky agent can read flaky.yml (#1682). */
  test('It gets the runs of the workflow it names', async () => {
    const run = await agentRun({
      'runs/8.json': mainRun(8, 'b8'),
      'runs/9.json': mainRun(9, 'b9', {
        workflow: 'flaky.yml',
        title: 'Flaky (10)',
        conclusion: 'failure',
      }),
    });
    expect(JSON.parse(run.read('runs.json'))).toMatchObject([
      { id: 9, displayTitle: 'Flaky (10)' },
    ]);
  });
});

/** An agent that asks for no runs gets no `.state/runs/` folder. */
describe('An agent that asks for no runs', () => {
  const agentRun = agentWith('qa', {});

  /** Its run starts with no runs copied in. */
  test('It gets no runs folder', async () => {
    const run = await agentRun({ 'runs/1.json': mainRun(1, 'b1') });
    expect(run.started).toBe(true);
    expect(run.has('')).toBe(false);
  });
});

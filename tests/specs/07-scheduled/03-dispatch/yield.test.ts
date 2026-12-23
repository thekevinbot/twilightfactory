/**
 * A workflow tf dispatches for a scheduled agent, such as the tests-flaky agent's flaky.yml, is low priority: it gives
 * way to normal runs (#2644, #2816). GitHub Actions has no run priority, so tf is the priority layer. A run is low
 * priority when its title starts with `[low]`. Each spec seeds the store with the flaky run and a train's run, as the sync
 * writes them (#3396), and reads what tf sends GitHub.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { mainRun } from '../../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const MINUTE_MS = 60_000;

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * MINUTE_MS).toISOString();

interface Run {
  status: 'queued' | 'in_progress' | 'success' | 'cancelled';
  // Minutes since it was created.
  age: number;
}

const run = (id: number, sha: string, workflow: string, { status, age }: Run) =>
  mainRun(id, sha, {
    workflow,
    name: workflow,
    title: workflow === 'flaky.yml' ? '[low] Flaky (10)' : workflow,
    ...(status === 'queued' || status === 'in_progress'
      ? { status, conclusion: null }
      : { conclusion: status }),
    createdAt: ago(age),
    startedAt: ago(age),
    updatedAt: ago(age),
  });

const AGENTS = {
  'tests-flaky': {
    label: 'flaky',
    runs: 1,
    workflow: 'flaky.yml',
    dispatch: { n: 10 },
  },
  // Due, so its start shows tf has acted on the runs' first sync.
  witness: { label: 'witness', cron: '0 0 1 1 *' },
};

// tf's loop on a repo whose tests-flaky agent has flaky.yml dispatched for it. tf dispatched it an hour ago, when run 8
// was the newest, so run 9 is the one it asked for. Run 12 is a train's.
const loop = async ({ flaky, train }: { flaky: Run; train: Run }) => {
  const checkout = await trainCheckout(repo, []);
  const { cwd } = checkout;
  for (const [name, config] of Object.entries(AGENTS)) {
    const dir = path.join(cwd, 'agents', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'agent.json'),
      JSON.stringify({ name, ...config }),
    );
    writeFileSync(path.join(dir, 'system.md'), `The ${name} agent.\n`);
  }
  git(cwd, 'add', 'agents');
  git(cwd, 'commit', '-q', '-m', 'agents');
  git(cwd, 'push', '-q', 'origin', 'HEAD:main');
  git(cwd, 'fetch', '-q', 'origin');
  const main = git(cwd, 'rev-parse', 'HEAD');
  const worktree = path.join(cwd, '.worktrees/agent-tests-flaky');
  git(cwd, 'worktree', 'add', '-q', worktree, '-b', 'agent-tests-flaky');
  const state = path.join(worktree, '.state/scheduled');
  mkdirSync(state, { recursive: true });
  writeFileSync(path.join(worktree, '.state/.gitignore'), '*\n');
  writeFileSync(
    path.join(state, 'agent.json'),
    JSON.stringify({ state: 'complete', tries: 0, due: ago(60), run: 8 }),
  );
  const started = await startTrain(
    { ...checkout, main },
    {
      ...trainStore({ ...checkout, main }, []),
      'runs/9.json': run(9, main, 'flaky.yml', flaky),
      'runs/12.json': {
        ...run(12, main, 'train-tests.yml', train),
        branch: 'train',
      },
    },
  );
  const posted = async (route: string) =>
    (await started.github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}${route}`),
    );
  const cancels = () => posted('/actions/runs/9/cancel');
  const dispatches = async () =>
    (await posted('/actions/workflows/flaky.yml/dispatches')).map(({ body }) =>
      JSON.parse(body),
    );
  const startedAgent = (name: string) =>
    started
      .starts()
      .some(request => (request as { name?: string }).name === name);
  return { cancels, dispatches, startedAgent };
};

const until = async (done: () => Promise<boolean> | boolean) => {
  const deadline = Date.now() + 800;
  while (!(await done()) && Date.now() < deadline) {
    await sleep(20);
  }
  return done();
};

/** A dispatched flaky run gives way to normal runs, which GitHub can't do itself: it has no run priority (#2644, #2816). */
describe('A scheduled agent whose dispatched run is low priority', () => {
  /**
   * A train's tests wait for a runner behind the flaky run, so tf cancels the flaky run to let them go first and
   * dispatches it again right away, which puts it at the back of the queue. The agent isn't started on the cancelled run.
   */
  test('tf cancels its going flaky.yml run when a normal run is queued behind it, and dispatches it again', async () => {
    const { cancels, dispatches, startedAgent } = await loop({
      flaky: { status: 'in_progress', age: 50 },
      train: { status: 'queued', age: 45 },
    });
    expect(await until(async () => (await dispatches()).length > 0)).toBe(true);
    expect(await until(() => startedAgent('witness'))).toBe(true);
    expect(await cancels()).toHaveLength(1);
    expect(await dispatches()).toEqual([{ ref: 'main', inputs: { n: '10' } }]);
    expect(startedAgent('tests-flaky')).toBe(false);
  });

  /** A train's tests that are going have their runners, so the flaky run takes nothing from them and runs on (#2816). */
  test('tf leaves its going flaky.yml run alone while a normal run is going', async () => {
    const { cancels, dispatches, startedAgent } = await loop({
      flaky: { status: 'in_progress', age: 50 },
      train: { status: 'in_progress', age: 45 },
    });
    expect(await until(() => startedAgent('witness'))).toBe(true);
    await sleep(100);
    expect(await cancels()).toEqual([]);
    expect(await dispatches()).toEqual([]);
  });

  /** A normal run queued before the flaky run is ahead of it already, so cancelling the flaky run gains it nothing (#2816). */
  test('tf leaves its going flaky.yml run alone while the only queued normal run is ahead of it', async () => {
    const { cancels, dispatches, startedAgent } = await loop({
      flaky: { status: 'in_progress', age: 45 },
      train: { status: 'queued', age: 50 },
    });
    expect(await until(() => startedAgent('witness'))).toBe(true);
    await sleep(100);
    expect(await cancels()).toEqual([]);
    expect(await dispatches()).toEqual([]);
  });

  /** A run cancelled by someone else, or by a job's timeout, isn't tf's to dispatch again: its agent starts on it, as on any finished run. */
  test('tf does not dispatch a flaky.yml run again that it did not cancel', async () => {
    const { dispatches, startedAgent } = await loop({
      flaky: { status: 'cancelled', age: 50 },
      train: { status: 'success', age: 40 },
    });
    expect(await until(() => startedAgent('tests-flaky'))).toBe(true);
    expect(await dispatches()).toEqual([]);
  });
});

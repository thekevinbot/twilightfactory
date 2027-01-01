/**
 * A scheduled agent can have tf dispatch a workflow for it instead of firing on a cron (#2643). The tests-flaky agent
 * runs the suite n times this way: tf dispatches flaky.yml once at least a day has passed since its last run and no CI
 * run has started or finished in the last 30 minutes, so it never competes with real work. Both times come from the
 * sync's copy of the runs, so tf lists no runs itself (#2652, #3396).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { given } from '../../../utils/given.ts';
import { agentsOnMain } from '../../../utils/scheduled.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { startTrain, warmTrain, trainStore } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { polled, settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const AGENTS = {
  'tests-flaky': {
    label: 'flaky',
    runs: 1,
    workflow: 'flaky.yml',
    dispatch: { n: 10 },
  },
  // Off, so tf dispatches its workflow only when asked.
  resting: { workflow: 'rest.yml', dispatch: { n: 3 }, active: false },
  witness: { cron: '0 0 1 1 *' },
};
const HOUR_MS = 60 * 60_000;
const MINUTE_MS = 60_000;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const run = (id: number, sha: string, workflow: string, at: string) =>
  mainRun(id, sha, {
    workflow,
    name: workflow,
    title: workflow,
    createdAt: at,
    startedAt: at,
    updatedAt: at,
  });

// tf's loop on a repo whose origin/main holds a tests-flaky agent that has tf dispatch flaky.yml with n = 10, and a
// witness on a due cron whose start shows the scheduled machine has stepped. The store holds the last flaky.yml run and
// the last CI run, a train's, each that long ago.
const loop = async ({ flaky, ci }: { flaky: number; ci: number }) => {
  const checkout = await trainCheckout(repo, []);
  const { cwd, main } = checkout;
  const started = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'runs/9.json': run(9, main, 'flaky.yml', ago(flaky)),
    'runs/12.json': {
      ...run(12, main, 'train-tests.yml', ago(ci)),
      branch: 'train',
    },
  });
  const requests = () => started.github.requests();
  return {
    // Whether tf started the witness and then finished all it was doing.
    witnessed: () => settledAfter(started.output, /^agent: start .*"witness"/m),
    dispatches: async (workflow = 'flaky.yml') =>
      (await requests())
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' &&
            absoluteUrl.endsWith(`/actions/workflows/${workflow}/dispatches`),
        )
        .map(({ body }) => JSON.parse(body)),
    // The run tf dispatched ends, and the sync writes it.
    ends: (id: number) =>
      seedStore(cwd, {
        [`runs/${id}.json`]: run(id, main, 'flaky.yml', ago(0)),
      }),
    startedAgent: (name: string) =>
      started
        .starts()
        .some(request => (request as { name?: string }).name === name),
    // The ids of the runs tf gave the agent to read.
    handed: (name: string) =>
      JSON.parse(
        readFileSync(
          path.join(cwd, `.worktrees/agent-${name}/.state/runs/runs.json`),
          'utf8',
        ),
      ).map(({ id }: { id: number }) => id),
    runNow: (name: string) =>
      runTf(cwd, started.env, 'run-agent', name, '--json'),
    runReads: async () =>
      (await requests()).filter(
        ({ method, absoluteUrl }) =>
          method === 'GET' &&
          /\/actions\/(?:runs|workflows\/[^/]+\/runs)(?:\?|$)/.test(
            absoluteUrl,
          ),
      ),
  };
};

/** The tests-flaky agent runs only when a day has passed since its last run and CI has been quiet for 30 minutes (#2643). */
describe('A scheduled agent that dispatches a workflow', () => {
  warmTrain(repo, { onMain: agentsOnMain(AGENTS) });

  /** Both conditions hold, so tf dispatches flaky.yml on main with the agent's n, once. */
  test('tf dispatches flaky.yml once when its last run was 25 hours ago and the last CI run 40 minutes ago', async () => {
    const { dispatches } = await loop({
      flaky: 25 * HOUR_MS,
      ci: 40 * MINUTE_MS,
    });
    expect(await polled(dispatches, found => found.length > 0)).toEqual([
      { ref: 'main', inputs: { n: '10' } },
    ]);
  });

  /** A CI run 10 minutes ago means real work may still be going, so the flaky run waits for a quiet spell. */
  test('tf dispatches nothing when the last CI run was 10 minutes ago', async () => {
    const { witnessed, dispatches } = await loop({
      flaky: 25 * HOUR_MS,
      ci: 10 * MINUTE_MS,
    });
    expect(await witnessed()).toBe(true);
    expect(await dispatches()).toEqual([]);
  });

  /** It runs at most once a day, so a run 20 hours ago holds the next one back however quiet CI is. */
  test('tf dispatches nothing when the last flaky run was 20 hours ago', async () => {
    const { witnessed, dispatches } = await loop({
      flaky: 20 * HOUR_MS,
      ci: 40 * MINUTE_MS,
    });
    expect(await witnessed()).toBe(true);
    expect(await dispatches()).toEqual([]);
  });

  /** The sync feeds the flaky run and the last CI run, so no tick lists runs itself (#2652, #3396). */
  test('tf lists no runs while the flaky agent waits for a quiet spell', async () => {
    const { witnessed, runReads } = await loop({
      flaky: 25 * HOUR_MS,
      ci: 10 * MINUTE_MS,
    });
    expect(await witnessed()).toBe(true);
    expect(await runReads()).toEqual([]);
  });

  /** tf has looked at all its agents, and the one that is off has no run. */
  describe('That is off', () => {
    const looked = given(async () => {
      const started = await loop({ flaky: 20 * HOUR_MS, ci: 40 * MINUTE_MS });
      await started.witnessed();
      return started;
    });

    /** It costs no runner time on its own, but Kevin can still ask for one run of it (#2347). */
    test('tf dispatches for an agent that is off only when asked to run it', async () => {
      const { dispatches, runNow } = looked();
      expect(await dispatches('rest.yml')).toEqual([]);
      await runNow('resting');
      expect(
        await polled(
          () => dispatches('rest.yml'),
          found => found.length > 0,
        ),
      ).toEqual([{ ref: 'main', inputs: { n: '3' } }]);
    });
  });
});

/** tf looks at its scheduled agents once a refresh, a minute unless set, here a tenth of a second. */
describe('A scheduled agent whose workflow tf dispatched', () => {
  warmTrain(repo, { refreshMs: 100, onMain: agentsOnMain(AGENTS) });

  /** The run is for the agent to read, so tf starts it on that one and not on the one before. */
  test('It starts on that run once it ends', async () => {
    const { dispatches, ends, startedAgent, handed } = await loop({
      flaky: 25 * HOUR_MS,
      ci: 40 * MINUTE_MS,
    });
    expect(await until(async () => (await dispatches()).length > 0)).toBe(true);
    expect(startedAgent('tests-flaky')).toBe(false);
    ends(14);
    expect(await until(() => startedAgent('tests-flaky'))).toBe(true);
    expect(handed('tests-flaky')).toEqual([14]);
  });
});

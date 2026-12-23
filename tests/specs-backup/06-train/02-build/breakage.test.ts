/**
 * Trains when something breaks (#2379): a build git can't finish, a `train` branch or pull request removed by hand,
 * GitHub failing or stalling mid-tick, and tf restarting while a train tests. Each spec starts tf on a repo whose
 * origin is a local bare repo and watches only what tf pushes there, what it sends GitHub, and what its pane shows.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { describe, expect, vi } from 'vitest';
import { branch, contains, env, fixture, git, listed, moveMain, opened, pushed, pushTrain, repo, TRAIN_PR, trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { startTf } from '../../../utils/tf.ts';

// The origin's update hook logs each ref a push changes, in order, and refuses the ref named in `locked`, as a
// server-side rule would.
const watchPushes = (origin: string) => {
  const log = path.join(origin, 'pushes.log');
  const locked = path.join(origin, 'locked');
  const hook = path.join(origin, 'hooks', 'update');
  writeFileSync(
    hook,
    ['#!/bin/sh', `if [ -f '${locked}' ] && [ "$1" = "$(cat '${locked}')" ]; then echo "$1 is locked" >&2; exit 1; fi`, `echo "$1 $3" >> '${log}'`, ''].join(
      '\n',
    ),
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

const runsPath = (sha: string) => `repos/${repo}/actions/workflows/train-tests.yml/runs?head_sha=${sha}`;

const runsOf = (sha: string, status: 'in_progress' | 'completed', conclusion: 'failure' | null = null) => ({
  total_count: 1,
  workflow_runs: [
    {
      id: 7,
      status,
      conclusion,
      head_sha: sha,
      head_branch: 'train',
      display_title: 'Train',
      html_url: `https://github.com/${repo}/actions/runs/7`,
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
    return method === 'GET' && pathname === `/${want}` && params.every(([key, value]) => searchParams.get(key) === value);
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

const trainOpened = (log: string) => opened(log).filter(({ head }) => head === 'train');

// Train's merges since main: their first parent on main, and the heads merged in.
const ridersOf = (origin: string, main: string, train: string) => {
  const merges = git(origin, 'rev-list', '--first-parent', '--merges', `${main}..${train}`).split('\n').filter(Boolean);
  return merges.map(merge => git(origin, 'rev-parse', `${merge}^2`)).toSorted();
};

/** A build that git can't finish, for a reason other than a conflict, fails loudly and leaves no wrong train (#1905, #2379). */
describe('A train build git cannot finish', () => {
});

/** A train branch or train pull request removed by hand: tf starts over from main, as nothing is stored (#2379). */
describe('A train removed by hand', () => {
});

/**
 * GitHub failing or stalling in the middle of a tick (#2379): an error is not an answer, so tf must not split or
 * build on it, and must act on what GitHub says once it answers again.
 */
describe('GitHub failing mid-tick', () => {

  /**
   * A GitHub call that never answers used to hold every later train tick, so no train was built for hours without a
   * word (#2383). With a short tick bound, tf must say the tick did not finish and build the train on a later tick.
   */
  test('A tick hung on a GitHub read shows that the tick did not finish, and a later tick builds the train', async ({ terminal }) => {
    const { cwd, origin, main, heads } = await trainRepo([12]);
    const rules = `repos/${repo}/rulesets`;
    const requests = await wiremockRequests();
    const { term } = await startTf(terminal, {
      fixture: fixture(heads, {
        files: {
          [`${rules}@1.json`]: [{ id: 1, name: 'main' }],
          [`${rules}@1.delay.json`]: 120_000,
          [`${rules}@2.json`]: [{ id: 1, name: 'main' }],
        },
      }),
      log: requests.log,
      cwd,
      // A stall shorter than the bound, so the next tick sends its own read instead of sharing the hung one.
      env: { ...env, TF_TRAIN_TICK_MS: '2000', TF_GITHUB_STALL_MS: '1000' },
    });

    await expectTerminal(term.getByText(/tf: train: tick did not finish/)).toBeVisible({ timeout: 15_000 });
    const train = await pushed(origin, 'train');
    expect(ridersOf(origin, main, train)).toEqual([heads.get(12)]);
  }, 45_000);
});

/** tf stores nothing, so a restart mid-train derives the same train from git and GitHub and leaves it be (#2379). */
describe('tf restarting mid-train', () => {
});

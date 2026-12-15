/** 07-scheduled/01-base, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import type { ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { expect } from 'vitest';
import { test } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';
/**
 * A scheduled agent can have tf dispatch a workflow for it instead of firing on a cron (#2643). The tests-flaky agent
 * runs the suite n times this way: tf dispatches flaky.yml once at least a day has passed since its last run and no CI
 * run has started or finished in the last 30 minutes, so it never competes with real work. Each spec runs `tf run` on a
 * repo of its own and reads the dispatches it sends. Its inputs come from gh's watch of the repository's runs, so a tick
 * sends no read of its own (#2652).
 */
describe('agent-lifecycle/implementors/scheduled-dispatch', () => {
  const API = 'api.github.com/repos/thekevinscott/twilightfactory';
  const HOUR_MS = 60 * 60_000;
  const MINUTE_MS = 60_000;

  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
      { cwd, encoding: 'utf8' },
    ).trim();

  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  const run = (id: number, workflow: string, at: string) => ({
    id,
    status: 'completed',
    conclusion: 'success',
    created_at: at,
    run_started_at: at,
    updated_at: at,
    head_sha: 'abc',
    head_branch: 'main',
    path: `.github/workflows/${workflow}`,
    display_title: workflow,
    html_url: `https://github.com/thekevinscott/twilightfactory/actions/runs/${id}`,
  });

  const listing = (runs: unknown[]) => ({
    total_count: runs.length,
    workflow_runs: runs,
  });

  // The last flaky.yml run and the last CI run, a train's, each that long ago.
  const fixture = ({ flaky, ci }: { flaky: number; ci: number }) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-dispatch-fixture-'));
    const flakyRun = run(9, 'flaky.yml', ago(flaky));
    const ciRun = run(12, 'train-tests.yml', ago(ci));
    const answers = {
      [`${API}/issues.json`]: [],
      [`${API}/pulls.json`]: [],
      // Main's head: the loop reads it each tick, and without an answer no agent's step runs.
      [`${API}/commits/HEAD.json`]: { sha: 'abc' },
      [`${API}/actions/workflows/tests.yml/runs.json`]: listing([]),
      [`${API}/actions/workflows/flaky.yml/runs.json`]: listing([flakyRun]),
      [`${API}/actions/workflows/train-tests.yml/runs.json`]: listing([ciRun]),
      [`${API}/actions/workflows/pr-tests.yml/runs.json`]: listing([]),
      [`${API}/actions/runs.json`]: listing(
        [ciRun, flakyRun].toSorted((a, b) =>
          b.created_at.localeCompare(a.created_at),
        ),
      ),
      [`${API}/actions/runs/9/jobs.json`]: { total_count: 0, jobs: [] },
      [`${API}/actions/workflows/flaky.yml/dispatches.204.json`]: {},
    };
    for (const [file, answer] of Object.entries(answers)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), JSON.stringify(answer));
    }
    return dir;
  };

  // origin/main holds a tests-flaky agent that has tf dispatch flaky.yml with n = 10, and no cron.
  const repo = async () => {
    const cwd = realpathSync(await gitRepo());
    mkdirSync(path.join(cwd, 'agents', 'tests-flaky'), { recursive: true });
    writeFileSync(
      path.join(cwd, 'agents', 'tests-flaky', 'agent.json'),
      JSON.stringify({
        name: 'tests-flaky',
        label: 'flaky',
        runs: 1,
        workflow: 'flaky.yml',
        dispatch: { n: 10 },
      }),
    );
    writeFileSync(
      path.join(cwd, 'agents', 'tests-flaky', 'system.md'),
      'The tests-flaky agent.\n',
    );
    git(cwd, 'add', 'agents');
    git(cwd, 'commit', '-q', '-m', 'agents');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    return cwd;
  };

  const loop = async (fixtureDir: string) => {
    const { log } = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixtureDir, log, 'gho_scheduled_dispatch'),

      TF_WATCH_MS: '500',
      TF_REFRESH_MS: '500',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd: await repo(),
      env,
      stdio: 'ignore',
    });
    started.push(child);
    const requests = () => requestLog(log);
    return {
      dispatches: () =>
        requests().filter(
          ({ method, url }) =>
            method === 'POST' &&
            url.endsWith('/actions/workflows/flaky.yml/dispatches'),
        ),
      // The flaky run's listing, read directly or as the repository's runs.
      runReads: () =>
        requests().filter(
          ({ method, url }) => method === 'GET' && RUN_LISTING.test(url),
        ),
      // A run listing read on a tick rather than by gh's watch, which marks its own requests as events.
      plainRunReads: () =>
        requests()
          .filter(
            ({ method, url, headers }) =>
              method === 'GET' &&
              RUN_LISTING.test(url) &&
              headers['x-tf-path'] !== 'event',
          )
          .map(({ url }) => url),
    };
  };

  const RUN_LISTING = /\/actions\/(?:runs|workflows\/[^/]+\/runs)(?:\?|$)/;

  const poll = { timeout: 30_000, interval: 100 };

  /** The tests-flaky agent runs only when a day has passed since its last run and CI has been quiet for 30 minutes (#2643). */
  describe('A scheduled agent that dispatches a workflow', () => {
    /** A CI run 10 minutes ago means real work may still be going, so the flaky run waits for a quiet spell. */
    test('tf dispatches nothing when the last CI run was 10 minutes ago', async () => {
      const { dispatches, runReads } = await loop(
        fixture({ flaky: 25 * HOUR_MS, ci: 10 * MINUTE_MS }),
      );
      await expect.poll(() => runReads().length, poll).toBeGreaterThan(3);
      expect(dispatches()).toEqual([]);
    }, 60_000);

    /** It runs at most once a day, so a run 20 hours ago holds the next one back however quiet CI is. */
    test('tf dispatches nothing when the last flaky run was 20 hours ago', async () => {
      const { dispatches, runReads } = await loop(
        fixture({ flaky: 20 * HOUR_MS, ci: 40 * MINUTE_MS }),
      );
      await expect.poll(() => runReads().length, poll).toBeGreaterThan(3);
      expect(dispatches()).toEqual([]);
    }, 60_000);

    /** gh's watch of the repository's runs feeds the flaky run and the last CI run, so no tick lists runs itself (#2652). */
    test("tf lists no runs outside gh's watch while the flaky agent waits for a quiet spell", async () => {
      const { runReads, plainRunReads } = await loop(
        fixture({ flaky: 25 * HOUR_MS, ci: 10 * MINUTE_MS }),
      );
      await expect.poll(() => runReads().length, poll).toBeGreaterThan(3);
      expect(plainRunReads()).toEqual([]);
    }, 60_000);
  });
});

/** 02-system/02-go, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { describe } from 'vitest';
import { expect } from 'vitest';
import { vi } from 'vitest';
import { env as env_1 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_1 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TerminalFactory } from 'curtaincall-cli/vitest';
import { startTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { waitForStatus } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { wiremockToken } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { installationId } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { afterEach } from 'vitest';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { test } from 'curtaincall-cli/vitest';

/**
 * Tests on main under trains (#2463). Kevin wants every commit on main checked, or being checked, even though only a
 * green train moves main. That reverses #1924, which ran nothing on main under trains. These specs watch only the
 * dispatches tf sends GitHub (#2367).
 */
describe('merging/trains/main-runs', () => {
  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');
  const isPulls = ({ url }: { url: string }) =>
    url.includes('/pulls?state=open');

  const dispatched = (log: string) => requestLog(log).filter(isDispatch);

  // Resolves once tf has listed the open pull requests a few more times, one listing per tick.
  const ticked = async (log: string, more = 3) => {
    const from = requestLog(log).filter(isPulls).length;
    await vi.waitFor(
      () => {
        if (requestLog(log).filter(isPulls).length < from + more) {
          throw new Error(`tf has not ticked ${more} more times`);
        }
      },
      { timeout: 15_000, interval: 100 },
    );
  };

  // GitHub's answers for main: its head is `bbb`, and the last tests.yml run on main is `run`, on `aaa`.
  const mainFiles = (status: 'in_progress' | 'completed') => {
    const at = `repos/${repo}`;
    return {
      [`${at}/actions/workflows/tests.yml.json`]: {
        id: 1,
        name: 'Tests',
        path: '.github/workflows/tests.yml',
        state: 'active',
      },
      [`${at}/actions/workflows/tests.yml/runs.json`]: {
        total_count: 1,
        workflow_runs: [
          {
            id: 9,
            status,
            conclusion: status === 'completed' ? 'success' : null,
            created_at: '2099-01-01T00:00:00Z',
            run_started_at: '2099-01-01T00:00:00Z',
            head_sha: 'aaa',
            head_branch: 'main',
            display_title: 'Tests (plain)',
            html_url: `https://github.com/${repo}/actions/runs/9`,
          },
        ],
      },
      [`${at}/actions/workflows/tests.yml/dispatches.204.json`]: '',
      [`${at}/commits/HEAD.json`]: { sha: 'bbb' },
      [`${at}/commits/main.json`]: { sha: 'bbb' },
      [`${at}/commits/bbb/statuses.json`]: [],
      [`${at}/statuses/bbb.201.json`]: {
        context: 'tf/tests',
        state: 'pending',
      },
    };
  };

  /** How tf tests main under `merge = "train"`: one run at a time, with main's newest head next (#2463). */
  describe('Tests on main under trains', () => {
    /**
     * Main moved to `bbb` while a run on `aaa` was in progress. tf starts no second run beside it. Once that run ends,
     * tf dispatches one run on main, which tests its newest head, so every commit on main is checked or being checked.
     */
    test("It runs main's tests one at a time under trains, and tests main's newest head once the run in flight ends", async () => {
      const { cwd, heads } = await trainRepo([]);
      const requests = await wiremockRequests();
      await runTf({
        fixture: fixture_1(heads, { files: mainFiles('in_progress') }),
        log: requests.log,
        cwd,
        env: env_1,
      });

      await ticked(requests.log);
      expect(dispatched(requests.log)).toEqual([]);

      wiremockEnv(
        fixture_1(heads, { files: mainFiles('completed') }),
        requests.log,
      );
      await vi.waitFor(
        () =>
          expect(
            dispatched(requests.log).map(({ body }) =>
              JSON.parse(body as string),
            ),
          ).toContainEqual(expect.objectContaining({ ref: 'main' })),
        {
          timeout: 15_000,
        },
      );
    }, 45_000);
  });
});

/**
 * The status line tf draws for main: a coloured dot and a word for each state. Kevin reads tf's state from this line, so each state needs its own look.
 */
describe('oversight/state/basic', () => {
  const shows = async (
    terminal: TerminalFactory,
    fixture: string,
    status: RegExp,
    env: Record<string, string> = { GH_TOKEN: 'gho_footer' },
  ) => waitForStatus((await startTf(terminal, { fixture, env })).term, status);

  /** A repository with tests due and no run yet shows a blue dot and "tests due". */
  test('It has never run', ({ terminal }) =>
    shows(terminal, 'state/tests-due', /🔵\s+tests due/));

  /** A cancelled run is not a failure, so main shows tests due again. */
  test('It does not show fixing when the last run was cancelled', ({
    terminal,
  }) => shows(terminal, 'state/cancelled', /🔵\s+tests due/));
});

/** The status row shows a refused test dispatch on main (#1343). */
describe('oversight/tf-mod-dispatch-failed', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * main's head carries tf's error mark from a refused dispatch, so the row says so in place of "tests due", with a
   * fixed label and never GitHub's message (#1343, #835).
   */
  test('It shows a failed dispatch of tests on the status row in place of tests due', async ({
    terminal,
  }) => {
    const cwd = await gitRepo();
    const { log } = await wiremockRequests();
    const term = startClaude(
      terminal,
      cwd,
      mod,
      { ...wiremockEnv('run/dispatch-failed', log, 'gho_mod'), TZ: 'UTC' },
      { cols: 160 },
    );
    await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({
      timeout: 15_000,
    });
    await expectTerminal(term.getByText(/tests dispatch failed/)).toBeVisible({
      timeout: 15_000,
    });
    expect(term.getByText('tests due').cells).toEqual([]);
    expect(term.getByText('workflow_dispatch').cells).toEqual([]);
  });
});

/**
 * Who tf acts as when it starts runs on GitHub: a configured GitHub App, or the user's token (#101). WireMock never checks the app key's signature, so each test makes a throwaway one.
 */
describe('reliability/run/app-actor', () => {
  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');

  // A throwaway key made for this run; WireMock never checks the signature.
  const appConfig = (log: string, { key = true } = {}) => {
    const config = mkdtempSync(path.join(tmpdir(), 'tf-config-'));
    const dir = path.join(config, 'twilightfactory');
    mkdirSync(dir);
    writeFileSync(
      path.join(dir, 'github-app.json'),
      JSON.stringify({ appId: 123, installationId: installationId(log) }),
    );
    if (key) {
      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      });
      writeFileSync(path.join(dir, 'github-app.pem'), privateKey);
    }
    return config;
  };

  /** The dispatch carries the app's installation token, while reads keep the user's token. Runs then show the app as their actor. */
  test('It starts runs as the GitHub App when one is configured', async ({
    terminal,
  }) => {
    const requests = await wiremockRequests();
    await startTf(terminal, {
      fixture: 'run/go-plain-app',
      log: requests.log,
      env: { GH_TOKEN: 'gho_run', XDG_CONFIG_HOME: appConfig(requests.log) },
    });
    const dispatch = await requests.next(isDispatch);
    expect(dispatch.authorization).toBe(
      `token ${wiremockToken(requests.log, 'ghs_fromapp')}`,
    );
    const reads = requestLog(requests.log).filter(
      ({ method, url }) =>
        method === 'GET' && url.includes('api.github.com/repos/'),
    );
    expect(reads.map(request => request.authorization)).toEqual(
      reads.map(() => `token ${wiremockToken(requests.log, 'gho_run')}`),
    );
  });

  /** With no app config, the dispatch falls back to the user's token, so tf works out of the box. */
  test('It starts runs with the user token when no app is configured', async ({
    terminal,
  }) => {
    const requests = await wiremockRequests();
    const config = mkdtempSync(path.join(tmpdir(), 'tf-config-'));
    await startTf(terminal, {
      fixture: 'run/go-plain-app',
      log: requests.log,
      env: { GH_TOKEN: 'gho_run', XDG_CONFIG_HOME: config },
    });
    const dispatch = await requests.next(isDispatch);
    expect(dispatch.authorization).toBe(
      `token ${wiremockToken(requests.log, 'gho_run')}`,
    );
  });
});

/**
 * tf still starts a run when its GitHub App's installation doesn't cover the repo: GitHub denies the app's dispatch
 * and tf sends it again with the user's token. That fallback once hung on itself and main went six hours without a
 * test run (incident 2026-12-07-main-hung-on-first-go, #1570, #1574). This drives tf from outside, on a fixture where
 * the app's dispatch gets a 403, and took over from packages/gh's unit test, which CI no longer runs (#2363).
 */
describe('reliability/run/app-denied', () => {
  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');

  // A throwaway key made for this run; WireMock never checks the signature.
  const appConfig = (log: string) => {
    const config = mkdtempSync(path.join(tmpdir(), 'tf-config-'));
    const dir = path.join(config, 'twilightfactory');
    mkdirSync(dir);
    writeFileSync(
      path.join(dir, 'github-app.json'),
      JSON.stringify({ appId: 123, installationId: installationId(log) }),
    );
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    writeFileSync(path.join(dir, 'github-app.pem'), privateKey);
    return config;
  };

  /**
   * The app's dispatch is denied, and the same dispatch follows with the user's token, so main's run still starts.
   * Incident 2026-12-07-main-hung-on-first-go on packages/docs/incidents.md.
   */
  test("It starts the run with the user token when GitHub denies the app's dispatch", async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/go-plain-app-denied',
      log: requests.log,
      env: { GH_TOKEN: 'gho_run', XDG_CONFIG_HOME: appConfig(requests.log) },
    });
    await requests.next(
      request =>
        isDispatch(request) &&
        request.authorization ===
          `token ${wiremockToken(requests.log, 'gho_run')}`,
    );
    expect(
      requestLog(requests.log)
        .filter(isDispatch)
        .map(request => request.authorization),
    ).toEqual([
      `token ${wiremockToken(requests.log, 'ghs_fromapp')}`,
      `token ${wiremockToken(requests.log, 'gho_run')}`,
    ]);
  });
});

/** What tf does when GitHub refuses its dispatch of tests on main (#1343). */
describe('reliability/run/dispatch-failed', () => {
  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');
  const isMark = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' && url.endsWith('/statuses/bbb');

  /** tf marks the head's `tf/tests` status as an error, so the pane can show the refusal instead of a silent stall (#1343). */
  test("When GitHub refuses tf's dispatch of tests on main, tf marks the head's tf/tests status as an error", async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/dispatch-refused',
      log: requests.log,
      env: { GH_TOKEN: 'gho_refused', TF_REFRESH_MS: '200' },
    });
    await vi.waitFor(
      () => {
        if (requestLog(requests.log).filter(isDispatch).length < 2) {
          throw new Error('too few dispatches');
        }
      },
      { timeout: 10_000 },
    );
    const marks = requestLog(requests.log)
      .filter(isMark)
      .map(({ body }) => JSON.parse(body as string));
    expect(marks).toContainEqual(
      expect.objectContaining({ context: 'tf/tests', state: 'error' }),
    );
  }, 30_000);
});

/**
 * tf marks main's head with a `tf/tests` commit status when it dispatches, so a restarted tf knows a run is on its way before GitHub lists it (#385).
 */
describe('reliability/run/dispatch-status', () => {
  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');

  /** The mark is what later ticks, and later tf processes, read to avoid a second dispatch. */
  test('Right after it dispatches tests on main, tf marks the head with a tf/tests commit status', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/go-plain',
      log: requests.log,
      env: { GH_TOKEN: 'gho_mark' },
    });
    const status = await requests.next(
      ({ method, url }) => method === 'POST' && url.endsWith('/statuses/bbb'),
    );
    expect(JSON.parse(status.body as string)).toMatchObject({
      context: 'tf/tests',
    });
  });

  /** The status is dated 2000 and no run lists for the head, so the dispatch was lost. tf tries again instead of waiting forever. */
  test("tf dispatches again when the head's tf/tests status is old and no run came of it", async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/dispatched-stale',
      log: requests.log,
      env: { GH_TOKEN: 'gho_stale' },
    });
    const dispatch = await requests.next(isDispatch);
    expect(JSON.parse(dispatch.body as string)).toEqual({
      ref: 'main',
      inputs: { kind: 'plain' },
    });
  });
});

/** tf on a repository whose main has never run tests (#1326). */
describe('reliability/run/first-run', () => {
  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');

  /** With no tests run on main, tf read no head and its dispatch failed on the statuses of ref "" (#1326). A new repository must still get its first run. The spec waits on the dispatch itself, since a slow runner can reach a fixed refresh count before tf dispatches (#3182). */
  test('tf dispatches the first tests run on a repo whose main has none', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/no-runs',
      log: requests.log,
      env: {
        GH_TOKEN: 'gho_first_run',
        TF_REFRESH_MS: '200',
        TF_WATCH_MS: '200',
      },
    });
    await vi.waitFor(
      () => {
        if (!requestLog(requests.log).some(isDispatch)) {
          throw new Error('no dispatch yet');
        }
      },
      { timeout: 20_000 },
    );
    expect(
      requestLog(requests.log)
        .filter(isDispatch)
        .map(({ body }) => JSON.parse(body as string)),
    ).toContainEqual({ ref: 'main', inputs: { kind: 'plain' } });
  }, 30_000);
});

/**
 * When main is GO, the loop dispatches tests at once, and says why when it doesn't (#1486). Timers are set to an hour, so only the loop's first tick and first poll can dispatch.
 */
describe('reliability/run/go-dispatches', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const HOUR_MS = String(60 * 60 * 1000);

  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');

  // Hourly timers, so only the loop's first tick and first poll can dispatch.
  const runOnce = async (fixture: string, token: string) => {
    const requests = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture, requests.log, token),

      TF_REFRESH_MS: HOUR_MS,
      TF_WATCH_MS: HOUR_MS,
      TF_POLL_MS: HOUR_MS,
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd: await gitRepo(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return { requests, output: () => output };
  };

  /** The last run is green and over an hour old, and main has new commits. The fixture has no answer for the failing issues, which a GO never needs, so a failed read there must not block the dispatch (#1486). */
  test('With main GO and no run in progress, the loop dispatches tests.yml within one tick', async () => {
    const { requests } = await runOnce('state/tests-due', 'gho_go_one_tick');
    const dispatches = () =>
      requestLog(requests.log)
        .filter(isDispatch)
        .map(({ body }) => JSON.parse(body as string));
    await expect
      .poll(dispatches, { timeout: 15_000 })
      .toEqual([{ ref: 'main', inputs: { kind: 'plain' } }]);
  }, 30_000);

  /** tf dispatched on this head moments ago, so this GO skips the dispatch and prints the reason, instead of looking stuck (#1486). */
  test('A GO that does not dispatch prints why', async () => {
    const { output } = await runOnce(
      'run/dispatched-recently',
      'gho_go_says_why',
    );
    await expect
      .poll(output, { timeout: 15_000 })
      .toMatch(
        /^tf: main: GO did not dispatch: tests\.yml was dispatched on bbb at .+$/m,
      );
  }, 30_000);
});

/**
 * `tf run` is tf's loop with no screen: no terminal, no Pi (#542). It prints its state as plain lines for the journal.
 */
describe('reliability/run/headless', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  // `tf run` is tf's loop with no screen: no terminal, no Pi.
  const run = async (fixture: string) => {
    const requests = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture, requests.log, 'gho_run'),
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd: await gitRepo(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return { requests, output: () => output };
  };

  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');

  /** The loop does its work without a pane, and prints `main: GO` for the journal. */
  test('It dispatches the run that is due with no screen attached', async () => {
    const { requests, output } = await run('state/tests-due');
    const dispatch = await requests.next(isDispatch);
    expect(JSON.parse(dispatch.body).inputs).toEqual({ kind: 'plain' });
    await expect.poll(output, { timeout: 15_000 }).toMatch(/^main: GO$/m);
  });
});

/**
 * One dispatch of tests per commit on main, though GitHub is slow to list what tf dispatched (#1887). The spec runs
 * `tf run` against a GitHub that never lists the run or tf's mark (#2370).
 */
describe('reliability/run/one-dispatch-per-go', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const isDispatch = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/actions/workflows/tests.yml/dispatches');

  /**
   * tf dispatched tests.yml on main twice for one commit, 3s apart (#1887). The loop reruns main every 200ms, and the
   * rerun after a GO, before GitHub lists the run or the `tf/tests` mark, must not dispatch again. The spec waits for the
   * GO's tick to end, which it does once GitHub lists the run or tf stops waiting for it.
   */
  test('One GO dispatches one run per commit, though the loop reruns main before GitHub lists the run or its mark', async () => {
    const requests = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(
        'state/tests-due',
        requests.log,
        'gho_one_dispatch_per_go',
      ),

      TF_REFRESH_MS: String(60 * 60 * 1000),
      TF_WATCH_MS: '200',
      TF_POLL_MS: '200',
      // This GitHub never lists the run, so the GO waits out its whole wait for it: a second, five polls, not 30 (#3680).
      TF_LISTED_WAIT_MS: '1000',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run', '--ticks'], {
      cwd: await gitRepo(),
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    const mainTicks = () => output.match(/^tick: main \d+$/gm)?.length ?? 0;
    const dispatches = () => requestLog(requests.log).filter(isDispatch).length;
    await expect.poll(dispatches, { timeout: 15_000 }).toBe(1);
    const beforeGo = mainTicks();
    await expect.poll(mainTicks, { timeout: 45_000 }).toBeGreaterThan(beforeGo);
    expect(dispatches()).toBe(1);
  }, 75_000);
});

/** tf reruns tests on main once a fix for a failed run merges (#185). */
describe('reliability/run/red-fixed', () => {
  /** The failed plain run is on aaa and main's head is bbb, so the fix has merged since. tf dispatches the same kind of run to see if the fix worked. */
  test('It reruns the kind of run that went red once a fix has merged to main', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/red-fixed',
      log: requests.log,
      env: { GH_TOKEN: 'gho_run' },
    });
    const dispatch = await requests.next(
      ({ method, url }) =>
        method === 'POST' &&
        url.endsWith('/actions/workflows/tests.yml/dispatches'),
    );
    expect(JSON.parse(dispatch.body as string)).toEqual({
      ref: 'main',
      inputs: { kind: 'plain' },
    });
  });
});

/** When tf starts a plain tests run on main. */
describe('reliability/run/run', () => {
  /** The fixture's measured run is dated 2099, so it always counts as within the last day, and a plain run is what's due. */
  test('It starts a plain run on main when a plain run is due', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/go-plain',
      log: requests.log,
      env: { GH_TOKEN: 'gho_run' },
    });
    const dispatch = await requests.next(
      ({ method, url }) =>
        method === 'POST' &&
        url.endsWith('/actions/workflows/tests.yml/dispatches'),
    );
    expect(JSON.parse(dispatch.body as string)).toEqual({
      ref: 'main',
      inputs: { kind: 'plain' },
    });
  });

  /** A main with no runs at all still gets a plain run, not a stall waiting for history. */
  test('It starts a plain run on main when main has no runs', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'run/go-measured',
      log: requests.log,
      env: { GH_TOKEN: 'gho_run' },
    });
    const dispatch = await requests.next(
      ({ method, url }) =>
        method === 'POST' &&
        url.endsWith('/actions/workflows/tests.yml/dispatches'),
    );
    expect(JSON.parse(dispatch.body as string)).toEqual({
      ref: 'main',
      inputs: { kind: 'plain' },
    });
  });
});

/**
 * tf runs its loop in a checkout of any repository, here thekevinbot/sample-repo, and never reaches for its own (#1118).
 */
describe('reliability/run/second-repo', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  // #1118: tf runs its loop in a checkout of any repository, here thekevinbot/sample-repo, and never reaches for its own.
  const run = async (fixture: string) => {
    const requests = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture, requests.log, 'gho_sample_repo'),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd: await gitRepo('thekevinbot/sample-repo'),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    return requests;
  };

  const ownRepo = (log: string) =>
    requestLog(log)
      .map(({ url }) => url)
      .filter(url => url.includes('thekevinscott/twilightfactory'));

  /** The dispatch goes to sample-repo, and no request names thekevinscott/twilightfactory, which was hard-coded before (#1118). */
  test('It dispatches the tests on main of the repository it runs in', async () => {
    const requests = await run('run/sample-repo-due');
    const dispatch = await requests.next(
      ({ method, url }) =>
        method === 'POST' &&
        url.endsWith(
          '/repos/thekevinbot/sample-repo/actions/workflows/tests.yml/dispatches',
        ),
    );
    expect(JSON.parse(dispatch.body as string)).toEqual({
      ref: 'main',
      inputs: { kind: 'plain' },
    });
    expect(ownRepo(requests.log)).toEqual([]);
  });
});

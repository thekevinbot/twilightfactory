/** 07-scheduled/02-new-run, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { loopUnit } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { modTicks } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach } from 'vitest';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

/**
 * `tf run-agent <name> --json` asks tf's loop to run a scheduled agent now, through the same route the review site's pane
 * uses (#2108). The mod's robot popover runs it, so the mod and the browser share one copy of run-now (#2118).
 */
describe('agent-lifecycle/run-agent-command', () => {
  const STATE_FILE = '.worktrees/agent-nightly/.state/scheduled/agent.json';

  // A checkout with one scheduled agent that ran already and is due again next year.
  const setUp = async () => {
    const cwd = await gitRepo();
    mkdirSync(path.join(cwd, 'agents', 'nightly'), { recursive: true });
    writeFileSync(
      path.join(cwd, 'agents', 'nightly', 'agent.json'),
      JSON.stringify({ name: 'nightly', cron: '0 3 * * *' }),
    );
    mkdirSync(path.dirname(path.join(cwd, STATE_FILE)), { recursive: true });
    writeFileSync(
      path.join(cwd, STATE_FILE),
      JSON.stringify({
        state: 'complete',
        tries: 1,
        due: '2027-12-01T03:00:00.000Z',
      }),
    );
    return cwd;
  };

  /**
   * The loop clears the agent's `due`, so its scheduled machine starts the run on the next tick, and the command prints the
   * loop's answer for the mod's toast. A name with no agent changes nothing and says so.
   */
  test("tf run-agent asks the loop to run a scheduled agent on its next tick and prints the loop's answer", async () => {
    const cwd = await setUp();
    const { log } = await wiremockRequests();
    const env = startLoop(cwd, {
      ...process.env,
      ...wiremockEnv('review/review-files', log, 'gho_run_agent'),
    });
    const ask = (name: string) =>
      JSON.parse(
        execFileSync(cli[0], [...cli.slice(1), 'run-agent', name, '--json'], {
          cwd,
          env,
          encoding: 'utf8',
        }),
      );
    expect(ask('nightly')).toEqual({
      queued: true,
      message: "nightly runs on tf's next tick",
    });
    expect(
      JSON.parse(readFileSync(path.join(cwd, STATE_FILE), 'utf8')),
    ).toEqual({ state: 'complete', tries: 1 });
    expect(ask('ghost')).toEqual({
      queued: false,
      message: 'ghost is not a scheduled agent',
    });
  }, 60_000);
});

/**
 * A robot button in the status row lists the scheduled agents in `agents/<name>/agent.json` with their next run, and runs one
 * now (#1239). Running one now asks tf's loop for the run, so it is delivered as a cron run is (#1253).
 */
describe('agent-lifecycle/tf-mod-scheduled-agents', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  const BRIEF = 'Spec brief: read README.md and report what is stale.';

  type Term = ReturnType<typeof startClaude>;

  // The last fire of `0 H * * *` at or before now, in UTC.
  const lastDaily = (hour: number) => {
    const now = new Date();
    const last = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        hour,
        0,
      ),
    );
    if (last.getTime() > now.getTime()) {
      last.setUTCDate(last.getUTCDate() - 1);
    }
    return last.toISOString();
  };

  const stateFile = (cwd: string, name: string) =>
    path.join(
      cwd,
      '.worktrees',
      `agent-${name}`,
      '.state',
      'scheduled',
      'agent.json',
    );

  // origin/main holds two agents, qa daily at 03:00 UTC and nightly daily at 22:00 UTC. Each ran before: its worktree
  // keeps the state file of a finished run, due at its latest fire. A new agent counts as due, so without one tf's loop,
  // which ticks scheduled agents (#1251), would start a run at a random point while the spec presses keys (#2868).
  const withAgents = async () => {
    const cwd = await gitRepo();
    for (const [name, hour] of [
      ['nightly', 22],
      ['qa', 3],
    ] as const) {
      mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
      writeFileSync(
        path.join(cwd, 'agents', name, 'agent.json'),
        JSON.stringify({ name, cron: `0 ${hour} * * *`, label: name }),
      );
      writeFileSync(
        path.join(cwd, 'agents', name, 'system.md'),
        `# ${name}\n\n${BRIEF} (${name})\n`,
      );
      mkdirSync(path.dirname(stateFile(cwd, name)), { recursive: true });
      writeFileSync(
        stateFile(cwd, name),
        `${JSON.stringify({ state: 'complete', tries: 0, due: lastDaily(hour) })}\n`,
      );
    }
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
        { cwd, stdio: 'ignore' },
      );
    git('add', 'agents');
    git('commit', '-q', '-m', 'agents');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
    return cwd;
  };

  const start = (
    terminal: Parameters<typeof startClaude>[0],
    cwd: string,
    log: string,
    extra: Record<string, string> = {},
  ) =>
    startClaude(
      terminal,
      cwd,
      mod,
      {
        ...wiremockEnv('claude-code/issue-row-robot-long', log, 'gho_mod'),

        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        ...extra,
      },
      { cols: 160 },
    );

  // Up from the first issue to the status, then right past review and release to the robot button. The command bar shows
  // while an issue row holds the ring and goes when Up leaves the list. Callers check the agents it lists, which only
  // the robot's popover does.
  const openAgents = async (term: Term) => {
    await expectTerminal(term.getByText(/review +release/)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('x close')).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x1b[A');
    await expectTerminal(term.getByText('x close')).notToBeVisible({
      timeout: 15_000,
    });
    term.write('\x1b[C');
    await expectTerminal(term.getByText(/review(?= +release)/)).toHaveStyle(
      { reverse: true },
      { timeout: 15_000 },
    );
    term.write('\x1b[C');
    await expectTerminal(term.getByText(/(?<=review +)release/)).toHaveStyle(
      { reverse: true },
      { timeout: 15_000 },
    );
    term.write('\x1b[C');
    await expectTerminal(term.getByText(/🤖(?= +⚙)/)).toHaveStyle(
      { reverse: true },
      { timeout: 15_000 },
    );
    term.write('\r');
    await expectTerminal(term.getByText('Esc close')).toBeVisible({
      timeout: 15_000,
    });
  };

  // Claude Code's question dialog drops answer keys read within a grace of the frame that draws it: 150 ms, or 600 ms when
  // it comes back from behind the prompt or a field. Nothing on screen marks the grace's end, so Enter goes again until
  // the dialog closes (#3465).
  const answerDialog = async (term: Term, option: string) => {
    for (let tries = 0; tries < 5; tries += 1) {
      term.write('\r');
      const closed = await expectTerminal(term.getByText(option))
        .notToBeVisible({ timeout: 700 })
        .then(
          () => true,
          () => false,
        );
      if (closed) {
        return;
      }
    }
    await expectTerminal(term.getByText(option)).notToBeVisible();
  };

  /**
   * Run clears the `due` on qa's state file, and a state file with no `due` counts as due, so the scheduled machine starts
   * the run on tf's next tick. The mod itself sends no prompt for qa (#1253).
   */
  test("Down rings a scheduled agent, and Enter on it asks to run it now; Run marks it due for tf's loop and starts nothing itself", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await withAgents();
    const qaState = stateFile(cwd, 'qa');
    const term = start(terminal, cwd, log, { TF_REFRESH_MS: '300' });
    await openAgents(term);
    await expectTerminal(term.getByText(/qa +\d{4}-/)).toBeVisible({
      timeout: 15_000,
    });
    // The popover rings its Esc hint a moment after it draws.
    await expectTerminal(term.getByText('Esc close')).toHaveStyle(
      { reverse: true },
      { timeout: 15_000 },
    );
    // Esc close, then nightly, then qa: the list is in name order.
    term.write('\x1b[B');
    await expectTerminal(term.getByText(/nightly(?= +\d{4}-)/)).toHaveStyle(
      { reverse: true },
      { timeout: 15_000 },
    );
    term.write('\x1b[B');
    await expectTerminal(term.getByText(/qa(?= +\d{4}-)/)).toHaveStyle(
      { reverse: true },
      { timeout: 15_000 },
    );
    term.write('\r');
    await expectTerminal(term.getByText('Run qa now?')).toBeVisible({
      timeout: 15_000,
    });
    await expectTerminal(term.getByText('❯ 1. Run')).toBeVisible();
    await answerDialog(term, '❯ 1. Run');
    // A state file with no `due` counts as due, so the scheduled machine starts the run on tf's next tick.
    await expect
      .poll(() => JSON.parse(readFileSync(qaState, 'utf8')), {
        timeout: 15_000,
      })
      .toEqual({ state: 'complete', tries: 0 });
    // Five refreshes of the mod: a prompt it sent for Run would have gone by then.
    await modTicks(loopUnit('thekevinscott/twilightfactory'), 5);
    expect(
      requestLog(log).some(({ body }) => body.includes(`${BRIEF} (qa)`)),
    ).toBe(false);
  }, 60_000);
});

/**
 * tf's loop runs the scheduled machine for each agent in agents/<name>/ and starts its runs through the agent machine
 * (#1125, packages/state-machines/scheduled/README.md). Each spec runs `tf run` on a repo of its own with agents on
 * origin/main and a fixture folder it builds, then reads what the loop did to the worktree, its journal and GitHub
 * (#2370).
 */
describe('agent-lifecycle/implementors/scheduled-agents', () => {
  const API = 'api.github.com/repos/thekevinscott/twilightfactory';
  const STATE_FILE = '.state/scheduled/agent.json';
  // Fires once a year, so a spec knows the fire a new run answers.
  const YEARLY = '0 0 1 1 *';
  const YEAR = new Date().getUTCFullYear();
  const DUE = `${YEAR}-01-01T00:00:00.000Z`;
  const LAST_YEAR = `${YEAR - 1}-01-01T00:00:00.000Z`;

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

  const runs = (workflowRuns: unknown[] = []) => ({
    total_count: workflowRuns.length,
    workflow_runs: workflowRuns,
  });

  const HEAD = 'abc';
  const PASSED = {
    id: 6,
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-07T00:00:00Z',
    head_sha: HEAD,
    display_title: 'Tests (plain)',
    html_url: 'https://github.com/thekevinscott/twilightfactory/actions/runs/6',
  };
  const FAILED = {
    ...PASSED,
    id: 7,
    conclusion: 'failure',
    created_at: '2026-12-07T01:00:00Z',
    html_url: 'https://github.com/thekevinscott/twilightfactory/actions/runs/7',
  };

  // Each key a file under the fixture folder, each value its JSON answer. Main's head and its last tests run answer the
  // loop's read of whether main is failing; without them that read fails and every agent's step fails with it.
  const fixture = (answers: Record<string, unknown> = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-scheduled-fixture-'));
    const all = {
      [`${API}/issues.json`]: [],
      [`${API}/pulls.json`]: [],
      [`${API}/commits/HEAD.json`]: { sha: HEAD },
      [`${API}/actions/workflows/tests.yml/runs.json`]: runs([PASSED]),
      ...answers,
    };
    for (const [file, answer] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), JSON.stringify(answer));
    }
    return dir;
  };

  // origin/main holds each agent's folder.
  const repoWith = async (agents: Record<string, object>) => {
    const cwd = realpathSync(await gitRepo());
    for (const [name, config] of Object.entries(agents)) {
      mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
      writeFileSync(
        path.join(cwd, 'agents', name, 'agent.json'),
        JSON.stringify({ name, label: name, ...config }),
      );
      writeFileSync(
        path.join(cwd, 'agents', name, 'system.md'),
        `The ${name} agent.\n`,
      );
    }
    git(cwd, 'add', 'agents');
    git(cwd, 'commit', '-q', '-m', 'agents');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    return cwd;
  };

  const worktree = (cwd: string, name: string) =>
    path.join(cwd, '.worktrees', `agent-${name}`);

  const stateOf = (cwd: string, name: string) => {
    const file = path.join(worktree(cwd, name), STATE_FILE);
    return existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : undefined;
  };

  // What an earlier run left behind: its worktree on agent-<name> from main, and its state file.
  const ranBefore = (cwd: string, name: string, state: object) => {
    const dir = worktree(cwd, name);
    git(
      cwd,
      'worktree',
      'add',
      '-q',
      '--no-track',
      dir,
      '-b',
      `agent-${name}`,
      'origin/main',
    );
    mkdirSync(path.dirname(path.join(dir, STATE_FILE)), { recursive: true });
    writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
    writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(state));
    return dir;
  };

  const loopEnv = (
    fixtureDir: string,
    log: string,
    every = 200,
    runtime = runtimeDir(),
  ) => ({
    ...process.env,
    ...wiremockEnv(fixtureDir, log, 'gho_scheduled'),

    TF_WATCH_MS: String(every),
    TF_REFRESH_MS: String(every),
    XDG_RUNTIME_DIR: runtime,
  });

  // `tf run` in `cwd`, ticking every `every` ms. Returns its journal so far.
  const loop = (
    cwd: string,
    fixtureDir: string,
    log: string,
    every = 200,
    runtime = runtimeDir(),
  ) => {
    const env = loopEnv(fixtureDir, log, every, runtime);
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return () => output;
  };

  const starts = (journal: string) =>
    journal
      .split('\n')
      .filter(line => line.startsWith('agent: start '))
      .map(line => JSON.parse(line.slice('agent: start '.length)));

  const poll = { timeout: 30_000, interval: 50 };

  /**
   * Each run gets its own worktree and branch, and the state file records which cron fire it answers, so that fire isn't
   * run twice. `disabled` lets an agent stay in the repo without running: it must not reach the schedule at all.
   */
  test('A new agent starts a run on agent-<name> from main with the fire it answers, and a disabled agent gets none', async () => {
    const { log } = await wiremockRequests();
    const cwd = await repoWith({
      qa: { cron: YEARLY },
      off: { cron: YEARLY, disabled: true },
    });
    // Slow ticks, so the state file is read before the next tick starts the agent.
    loop(cwd, fixture(), log, 3000);
    await expect
      .poll(() => stateOf(cwd, 'qa'), poll)
      .toEqual({ state: 'not-started', tries: 0, due: DUE });
    expect(git(worktree(cwd, 'qa'), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(
      'agent-qa',
    );
    expect(git(worktree(cwd, 'qa'), 'rev-parse', 'HEAD')).toBe(
      git(cwd, 'rev-parse', 'origin/main'),
    );
    expect(existsSync(worktree(cwd, 'off'))).toBe(false);
  }, 60_000);

  /** A new fire moves the worktree to the latest main, so each run sees current code and not the last run's base. */
  test('A fire since the last run starts a new run from the latest main', async () => {
    const { log } = await wiremockRequests();
    const cwd = await repoWith({ qa: { cron: YEARLY } });
    ranBefore(cwd, 'qa', { state: 'complete', tries: 1, due: LAST_YEAR });
    git(cwd, 'commit', '-q', '--allow-empty', '-m', 'later');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    loop(cwd, fixture(), log, 3000);
    await expect
      .poll(() => stateOf(cwd, 'qa'), poll)
      .toEqual({ state: 'not-started', tries: 0, due: DUE });
    expect(git(worktree(cwd, 'qa'), 'rev-parse', 'HEAD')).toBe(
      git(cwd, 'rev-parse', 'main'),
    );
  }, 60_000);

  /** Under trains tf runs no tests on main (#1924), so its last run is stale and main counts as passing (#1956). */
  test("Under trains, a fire runs even when main's last tests run failed", async () => {
    const { log } = await wiremockRequests();
    const cwd = await repoWith({ qa: { cron: YEARLY } });
    writeFileSync(path.join(cwd, '.twilightfactory.toml'), 'merge = "train"\n');
    loop(
      cwd,
      fixture({
        [`${API}/actions/workflows/tests.yml/runs.json`]: runs([FAILED]),
      }),
      log,
    );
    await expect
      .poll(() => stateOf(cwd, 'qa'), poll)
      .toMatchObject({ state: 'not-started', due: DUE });
  }, 60_000);

  /**
   * One scheduled agent whose step fails, here on a cron that doesn't parse, leaves the others to run (#1598). The bad
   * agent's error is reported and it gets no worktree; the good agent still gets its run, so one broken agent.json can't
   * stop every schedule.
   */
  test('A scheduled agent whose step fails leaves the other scheduled agents to run', async () => {
    const { log } = await wiremockRequests();
    const cwd = await repoWith({
      bad: { cron: 'not a cron' },
      good: { cron: '0 * * * *' },
    });
    const journal = loop(cwd, fixture(), log);
    await expect
      .poll(() => stateOf(cwd, 'good'), poll)
      .toMatchObject({ state: 'not-started', due: expect.any(String) });
    await expect
      .poll(() => journal(), poll)
      .toMatch(/^tf: scheduled agents: /m);
    const errors = new Set(
      journal()
        .split('\n')
        .filter(line => line.startsWith('tf: scheduled agents: ')),
    );
    expect(errors.size).toBe(1);
    expect(existsSync(worktree(cwd, 'bad'))).toBe(false);
  }, 60_000);

  /**
   * `tf run-agent` still runs an inactive agent once, so Kevin can watch one run without turning its cron on (#2347). An
   * agent that never ran gets its worktree and its run.
   */
  test('Run now starts one run of an inactive agent, even one that never ran', async () => {
    const { log } = await wiremockRequests();
    const cwd = await repoWith({ qa: { cron: YEARLY, active: false } });
    const fixtureDir = fixture();
    const runtime = runtimeDir();
    const journal = loop(cwd, fixtureDir, log, 200, runtime);
    const env = loopEnv(fixtureDir, log, 200, runtime);
    const runAgent = () => {
      try {
        return JSON.parse(
          execFileSync(cli[0], [...cli.slice(1), 'run-agent', 'qa', '--json'], {
            cwd,
            env,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }),
        );
      } catch {
        // The loop's socket isn't listening yet.
      }
    };
    await expect
      .poll(runAgent, poll)
      .toEqual({ queued: true, message: "qa runs on tf's next tick" });
    await expect
      .poll(() => stateOf(cwd, 'qa'), poll)
      .toMatchObject({ due: DUE });
    await expect
      .poll(() => starts(journal()).some(({ name }) => name === 'qa'), poll)
      .toBe(true);
  }, 60_000);
});

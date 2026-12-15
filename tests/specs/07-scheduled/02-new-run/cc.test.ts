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
import { vi } from 'vitest';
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

/**
 * An agent whose agent.json sets `merged` finds a brief of what merged into main since its last run in its worktree
 * when its run starts (#1925). Each pull request comes with its body, linked issue, size, files, flags and diff, ranked
 * so the riskiest come first. Each spec runs `tf run` on a repo whose main holds a dated history of merges, and reads
 * the brief its review agent's new run gets (#2370).
 */
describe('agent-lifecycle/implementors/scheduled-merged-brief', () => {
  const API = 'api.github.com/repos/thekevinscott/twilightfactory';
  const STATE_FILE = '.state/scheduled/agent.json';
  const YEAR = new Date().getUTCFullYear();
  // Fires once a year, so its first run's window is the 25 hours before 1 January.
  const REVIEW = {
    name: 'review',
    cron: '0 0 1 1 *',
    label: 'review',
    merged: true,
  };
  const OLD = `${YEAR - 1}-12-01T10:00:00Z`;
  const NEW = `${YEAR - 1}-12-31T01:00:00Z`;
  const LAST_DUE = `${YEAR - 1}-12-31T06:00:00.000Z`;
  const LATER = `${YEAR - 1}-12-31T10:00:00Z`;

  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const flag = (level: number, comment: string) =>
    `target = "file"\ncommit = "abc"\nfile = "packages/a.ts"\nline = 1\ncolumn = 1\nlevel = ${level}\ncomment = "${comment}"\nsource = "issue #101"\ncreated = 2026-12-07T00:00:00Z\n`;

  // main's history, with each merge dated where the brief's window needs it. origin/main is main, as a fetch would leave it.
  const history = async ({ later = false } = {}) => {
    const cwd = realpathSync(await buildHistory(later));
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
        { cwd, encoding: 'utf8' },
      ).trim();
    return { cwd, git };
  };

  const buildHistory = (later: boolean) => {
    const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'tf-repo-')));
    let date = OLD;
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
        {
          cwd,
          encoding: 'utf8',
          env: {
            ...process.env,
            GIT_AUTHOR_DATE: date,
            GIT_COMMITTER_DATE: date,
          },
        },
      ).trim();
    const write = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      writeFileSync(path.join(cwd, file), text);
    };
    const branch = (
      name: string,
      from: string,
      files: Record<string, string>,
    ) => {
      git('checkout', '-q', '-B', name, from);
      for (const [file, text] of Object.entries(files)) {
        write(file, text);
      }
      git('add', ...Object.keys(files));
      git('commit', '-q', '-m', `Work on ${name}`);
    };
    const merge = (into: string, from: string, message: string) => {
      git('checkout', '-q', into);
      git('merge', '-q', '--no-ff', '-m', message, from);
    };
    git('init', '-q', '-b', 'main');
    git('config', 'protocol.https.allow', 'never');
    git(
      'remote',
      'add',
      'origin',
      'https://github.com/thekevinscott/twilightfactory.git',
    );
    write('packages/a.ts', 'export const a = 1;\n');
    write('tests/specs/x.test.ts', "test('x', () => {});\n");
    write('docs/guide.md', '# Guide\n');
    write('agents/review/agent.json', JSON.stringify(REVIEW));
    write('agents/review/system.md', 'Review what merged.\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    // Merged before the window: not in the brief.
    branch('issue-5', 'main', { 'packages/old.ts': 'export const old = 1;\n' });
    merge('main', 'issue-5', 'Merge pull request #5 from owner/issue-5');
    date = NEW;
    // A train with two pull requests, merged with the subjects tf's train writes (#2604).
    branch('issue-11', 'main', {
      'packages/a.ts': 'export const a = 2;\nexport const b = 3;\n',
      'tests/specs/x.test.ts': "test('x', () => { expect(1).toBe(1); });\n",
      '.tf/review/aa11/comment.toml': flag(3, 'Low flag on eleven.'),
      '.tf/review/bb11/comment.toml': flag(1, 'High flag on eleven.'),
    });
    branch('issue-12', 'main', { 'docs/guide.md': '# Guide\n\nMore words.\n' });
    git('checkout', '-q', '-B', 'train', 'main');
    merge('train', 'issue-11', 'Train: pull request #11 from issue-11');
    merge('train', 'issue-12', 'Train: pull request #12 from issue-12');
    merge('main', 'train', 'Merge pull request #20 from owner/train');
    // Admin-merged, no train.
    branch('issue-13', 'main', {
      'packages/b.ts': 'export const b = 1;\n'.repeat(5),
    });
    merge('main', 'issue-13', 'Merge pull request #13 from owner/issue-13');
    // A fix train that lands one pull request (#2604).
    branch('issue-15', 'main', { 'packages/d.ts': 'export const d = 1;\n' });
    git('checkout', '-q', '-B', 'train-fix-30', 'main');
    merge('train-fix-30', 'issue-15', 'Fix train: pull request #15');
    merge(
      'main',
      'train-fix-30',
      'Merge pull request #31 from owner/train-fix-30',
    );
    if (later) {
      date = LATER;
      branch('issue-14', 'main', { 'packages/c.ts': 'export const c = 1;\n' });
      git('checkout', '-q', '-B', 'train', 'main');
      merge('train', 'issue-14', 'Train: pull request #14 from issue-14');
      merge('main', 'train', 'Merge pull request #21 from owner/train');
    }
    git('checkout', '-q', 'main');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    return cwd;
  };

  const PULLS = [
    {
      number: 11,
      title: 'Rank the brief',
      body: 'Ranks it.\n\nFixes #101',
      state: 'closed',
      merged_at: NEW,
      head: { ref: 'issue-11', sha: 'a' },
    },
    {
      number: 12,
      title: 'Reword the guide',
      body: 'Words.\n\nFixes #102',
      state: 'closed',
      merged_at: NEW,
      head: { ref: 'issue-12', sha: 'b' },
    },
    {
      number: 13,
      title: 'Add b',
      body: 'Adds b.',
      state: 'closed',
      merged_at: NEW,
      head: { ref: 'issue-13', sha: 'c' },
    },
    {
      number: 15,
      title: 'Add d',
      body: 'Adds d.',
      state: 'closed',
      merged_at: NEW,
      head: { ref: 'issue-15', sha: 'e' },
    },
    {
      number: 14,
      title: 'Add c',
      body: 'Adds c.',
      state: 'closed',
      merged_at: LATER,
      head: { ref: 'issue-14', sha: 'd' },
    },
  ];
  const ISSUES = [
    {
      number: 101,
      title: 'Give the agent a brief',
      body: 'Issue one-oh-one body.',
      state: 'closed',
    },
    {
      number: 102,
      title: 'Fix the guide',
      body: 'Issue one-oh-two body.',
      state: 'closed',
    },
  ];

  const fixture = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-scheduled-fixture-'));
    const answers = {
      [`${API}/issues.json`]: [],
      [`${API}/issues?state=closed.json`]: ISSUES,
      [`${API}/pulls.json`]: [],
      [`${API}/pulls?state=all.json`]: PULLS,
      [`${API}/commits/HEAD.json`]: { sha: 'abc' },
      [`${API}/actions/workflows/tests.yml/runs.json`]: {
        total_count: 0,
        workflow_runs: [],
      },
    };
    for (const [file, answer] of Object.entries(answers)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), JSON.stringify(answer));
    }
    return dir;
  };

  const worktree = (cwd: string) =>
    path.join(cwd, '.worktrees', 'agent-review');

  // `tf run` in `cwd`, ticking slowly enough that the brief is read before the next tick starts the agent.
  const loop = async (cwd: string) => {
    const { log } = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture(), log, 'gho_scheduled'),

      TF_WATCH_MS: '3000',
      TF_REFRESH_MS: '3000',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    started.push(
      spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env, stdio: 'ignore' }),
    );
  };

  const stateOf = (cwd: string) => {
    const file = path.join(worktree(cwd), STATE_FILE);
    return existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : undefined;
  };

  // The brief of the review agent's first run, once its run has started.
  const firstBrief = async () => {
    const { cwd } = await history();
    await loop(cwd);
    await vi.waitFor(
      () => {
        if (stateOf(cwd)?.state !== 'not-started') {
          throw new Error('no run yet');
        }
      },
      { timeout: 30_000, interval: 50 },
    );
    return {
      dir: worktree(cwd),
      text: readFileSync(
        path.join(worktree(cwd), '.state/merged/brief.md'),
        'utf8',
      ),
    };
  };

  /** The brief holds each pull request merged in the window, and none from before it. */
  test('A new run of an agent that sets merged gets a brief of each pull request merged since its last run', async () => {
    const { dir, text } = await firstBrief();
    expect(text).toContain('#11');
    expect(text).toContain('Rank the brief');
    expect(text).toContain('Ranks it.');
    expect(text).toContain('#101');
    expect(text).toContain('Give the agent a brief');
    expect(text).toContain('Issue one-oh-one body.');
    expect(text).toContain('tests/specs/x.test.ts');
    expect(text).toContain('packages/b.ts');
    expect(text).not.toContain('#5 ');
    expect(text).not.toContain('packages/old.ts');
    expect(
      readFileSync(path.join(dir, '.state/merged/11.diff'), 'utf8'),
    ).toContain('export const b = 3;');
    expect(existsSync(path.join(dir, '.state/merged/13.diff'))).toBe(true);
  }, 60_000);

  /**
   * A train's merges onto `train` end with the branch, and a fix train's start with "Fix train", so the brief reads both
   * to list each pull request a train landed by number (#2604).
   */
  test('The brief lists each pull request a train or a fix train landed', async () => {
    const { text } = await firstBrief();
    expect(text).toContain('## #11 Rank the brief');
    expect(text).toContain('## #12 Reword the guide');
    expect(text).toContain('## #15 Add d');
  }, 60_000);

  /** A pull request's flags read most important first, so the level 0 ones aren't missed. */
  test("The brief lists a pull request's flags highest level first", async () => {
    const { text } = await firstBrief();
    expect(text).toContain('High flag on eleven.');
    expect(text.indexOf('High flag on eleven.')).toBeLessThan(
      text.indexOf('Low flag on eleven.'),
    );
  }, 60_000);

  /**
   * A pull request that skipped the train is marked, since no batch tested it, and docs-only changes sink to the bottom.
   */
  test('The brief marks a pull request that landed without a train, and ranks docs-only changes last', async () => {
    const { text } = await firstBrief();
    const section = (number: number) =>
      text.split(/^## /m).find(part => part.startsWith(`#${number} `)) ?? '';
    expect(section(13)).toContain('without a train');
    expect(section(11)).not.toContain('without a train');
    expect(text.indexOf('## #13')).toBeLessThan(text.indexOf('## #12'));
    expect(text.indexOf('## #11')).toBeLessThan(text.indexOf('## #12'));
  }, 60_000);

  /** The window starts where the last run was due, so no merge falls between two runs. */
  test("The next run's brief starts where the last run's fire was due", async () => {
    const { cwd, git } = await history({ later: true });
    const dir = worktree(cwd);
    git(
      'worktree',
      'add',
      '-q',
      '--no-track',
      dir,
      '-b',
      'agent-review',
      'origin/main',
    );
    mkdirSync(path.join(dir, '.state/scheduled'), { recursive: true });
    writeFileSync(path.join(dir, '.state/.gitignore'), '*\n');
    writeFileSync(
      path.join(dir, STATE_FILE),
      JSON.stringify({ state: 'complete', tries: 1, due: LAST_DUE }),
    );
    await loop(cwd);
    await expect
      .poll(() => stateOf(cwd)?.state, { timeout: 30_000, interval: 50 })
      .toBe('not-started');
    const text = readFileSync(path.join(dir, '.state/merged/brief.md'), 'utf8');
    expect(text).toContain('## #14');
    expect(text).not.toContain('## #11');
    expect(text).not.toContain('## #13');
  }, 60_000);
});

/**
 * Agents get GitHub data from tf, never the gh CLI (#1395). An agent whose agent.json asks for `runs` finds the last
 * tests runs, their jobs and the jobs' logs in its worktree when its run starts: main's tests.yml runs by default, the
 * runs of the workflow it names (#1682), or with `trains` the finished Train tests runs of train and the other trains
 * (#2087). Each spec runs `tf run` on a repo of its own and reads the files its agent's new run gets (#2370).
 */
describe('agent-lifecycle/implementors/scheduled-runs', () => {
  const API = 'api.github.com/repos/thekevinscott/twilightfactory';
  const STATE_FILE = '.state/scheduled/agent.json';
  // Fires once a year, so a spec knows the fire a run answers.
  const YEARLY = '0 0 1 1 *';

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

  // Each key a file under the fixture folder, each value its JSON answer.
  const fixture = (answers: Record<string, unknown> = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-scheduled-fixture-'));
    const all = {
      [`${API}/issues.json`]: [],
      [`${API}/pulls.json`]: [],
      // Main's head: the loop reads it each tick, and without an answer no agent's step runs.
      [`${API}/commits/HEAD.json`]: { sha: 'abc' },
      [`${API}/actions/workflows/tests.yml/runs.json`]: {
        total_count: 0,
        workflow_runs: [],
      },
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

  // `tf run` in `cwd`, ticking every `every` ms. Returns its journal so far.
  const loop = (cwd: string, fixtureDir: string, log: string, every = 200) => {
    const env = {
      ...process.env,
      ...wiremockEnv(fixtureDir, log, 'gho_scheduled'),

      TF_WATCH_MS: String(every),
      TF_REFRESH_MS: String(every),
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return () => output;
  };

  const poll = { timeout: 30_000, interval: 50 };

  const RUN = {
    id: 7,
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-07T01:00:00Z',
    head_sha: 'abc',
    display_title: 'Tests (plain)',
    html_url: 'https://github.com/thekevinscott/twilightfactory/actions/runs/7',
    run_started_at: '2026-12-07T01:00:00Z',
    updated_at: '2026-12-07T01:10:00Z',
  };
  const JOB = {
    id: 70,
    name: 'budget',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-07T01:00:00Z',
    completed_at: '2026-12-07T01:05:00Z',
  };
  const SPEED = { cron: YEARLY, label: 'speed', runs: 2 };
  const TESTS_RUNS = `${API}/actions/workflows/tests.yml/runs`;

  const listing = (runs: unknown[]) => ({
    total_count: runs.length,
    workflow_runs: runs,
  });

  const readRuns = (cwd: string, name: string, file = 'runs.json') =>
    JSON.parse(
      readFileSync(path.join(worktree(cwd, name), '.state/runs', file), 'utf8'),
    );

  /** By default a scheduled agent that asks for runs reads main's tests.yml runs, their jobs and logs (#1564, #2370). */
  describe('runs of tests.yml on main', () => {
    /** tf writes runs.json, a jobs.json per run and a log per job under .state/runs/, so the speed agent can read timings without touching GitHub. */
    test("A new run of an agent that asks for runs gets main's last tests runs, their jobs and the job logs", async () => {
      const { log } = await wiremockRequests();
      const cwd = await repoWith({ 'tests-speed': SPEED });
      const github = fixture({
        [`${TESTS_RUNS}.json`]: listing([RUN]),
        [`${API}/actions/runs/7/jobs.json`]: { total_count: 1, jobs: [JOB] },
        [`${API}/actions/jobs/70/logs.json`]:
          'tf start-up in ms: first status 300, ready 450',
      });
      loop(cwd, github, log, 3000);
      await expect
        .poll(() => stateOf(cwd, 'tests-speed'), poll)
        .toMatchObject({ state: 'not-started' });
      expect(readRuns(cwd, 'tests-speed')).toMatchObject([
        { id: 7, conclusion: 'success', headSha: 'abc' },
      ]);
      expect(readRuns(cwd, 'tests-speed', '7/jobs.json')).toMatchObject([
        {
          id: 70,
          name: 'budget',
          startedAt: JOB.started_at,
          completedAt: JOB.completed_at,
        },
      ]);
      expect(
        readFileSync(
          path.join(worktree(cwd, 'tests-speed'), '.state/runs/7/70.log'),
          'utf8',
        ),
      ).toContain('tf start-up in ms:');
    }, 60_000);

    /**
     * Job logs come from tf's local store, `.twilightfactory/job-logs/<job id>.log`, not from GitHub (#3393, #3273). A log
     * already in the store reaches the agent with no read of it, and one read from GitHub lands in the store.
     */
    test("A new run's job logs come from tf's store, and a log read from GitHub lands there", async () => {
      const { log } = await wiremockRequests();
      const cwd = await repoWith({ 'tests-speed': SPEED });
      const store = path.join(cwd, '.twilightfactory', 'job-logs');
      mkdirSync(store, { recursive: true });
      writeFileSync(
        path.join(store, '70.log'),
        'tf start-up in ms: first status 111, ready 222',
      );
      const second = { ...RUN, id: 8 };
      const github = fixture({
        [`${TESTS_RUNS}.json`]: listing([second, RUN]),
        [`${API}/actions/runs/7/jobs.json`]: { total_count: 1, jobs: [JOB] },
        [`${API}/actions/runs/8/jobs.json`]: {
          total_count: 1,
          jobs: [{ ...JOB, id: 80 }],
        },
        [`${API}/actions/jobs/70/logs.json`]:
          'tf start-up in ms: first status 300, ready 450',
        [`${API}/actions/jobs/80/logs.json`]:
          'tf start-up in ms: first status 333, ready 444',
      });
      loop(cwd, github, log, 3000);
      await expect
        .poll(() => stateOf(cwd, 'tests-speed'), poll)
        .toMatchObject({ state: 'not-started' });
      expect(
        readFileSync(
          path.join(worktree(cwd, 'tests-speed'), '.state/runs/7/70.log'),
          'utf8',
        ),
      ).toBe('tf start-up in ms: first status 111, ready 222');
      expect(
        requestLog(log).filter(({ url }) =>
          new URL(url).pathname.endsWith('/actions/jobs/70/logs'),
        ),
      ).toEqual([]);
      expect(
        readFileSync(
          path.join(worktree(cwd, 'tests-speed'), '.state/runs/8/80.log'),
          'utf8',
        ),
      ).toBe('tf start-up in ms: first status 333, ready 444');
      expect(readFileSync(path.join(store, '80.log'), 'utf8')).toBe(
        'tf start-up in ms: first status 333, ready 444',
      );
    }, 60_000);

    /** With no runs on main, runs.json is an empty list and the run still starts (#1564). An empty history is not an error. */
    test('A new run of an agent that asks for runs starts when main has none', async () => {
      const { log } = await wiremockRequests();
      const cwd = await repoWith({ 'tests-speed': SPEED });
      loop(cwd, fixture(), log, 3000);
      await expect
        .poll(() => stateOf(cwd, 'tests-speed'), poll)
        .toMatchObject({ state: 'not-started' });
      expect(readRuns(cwd, 'tests-speed')).toEqual([]);
    }, 60_000);

    /** A failed read must not leave a half-started run behind. No state file is written, so the next tick tries the whole step again. */
    test('A new run whose runs read fails leaves the state file as it was and is tried again on the next tick', async () => {
      const { log } = await wiremockRequests();
      const cwd = await repoWith({ 'tests-speed': SPEED });
      const github = fixture({
        [`${TESTS_RUNS}?per_page=2@1.500.json`]: { message: 'Server Error' },
        [`${TESTS_RUNS}?per_page=2@2.json`]: listing([RUN]),
        [`${API}/actions/runs/7/jobs.json`]: { total_count: 1, jobs: [JOB] },
        [`${API}/actions/jobs/70/logs.json`]: '',
      });
      const reads = () =>
        requestLog(log).filter(
          ({ url }) =>
            url.includes('/tests.yml/runs') &&
            new URL(url).searchParams.get('per_page') === '2',
        );
      loop(cwd, github, log, 3000);
      await expect.poll(() => reads().length, poll).toBe(1);
      expect(
        existsSync(path.join(worktree(cwd, 'tests-speed'), STATE_FILE)),
      ).toBe(false);
      await expect
        .poll(() => stateOf(cwd, 'tests-speed'), poll)
        .toMatchObject({ state: 'not-started', tries: 0 });
      expect(reads().length).toBeGreaterThanOrEqual(2);
    }, 60_000);

    /** Only agents that ask for runs pay for the Actions reads, which share tf's rate limit. */
    test('A new run of an agent that asks for no runs reads none', async () => {
      const { log } = await wiremockRequests();
      const cwd = await repoWith({ qa: { cron: YEARLY } });
      loop(cwd, fixture({ [`${TESTS_RUNS}.json`]: listing([RUN]) }), log, 3000);
      await expect
        .poll(() => stateOf(cwd, 'qa'), poll)
        .toMatchObject({ state: 'not-started' });
      expect(existsSync(path.join(worktree(cwd, 'qa'), '.state/runs'))).toBe(
        false,
      );
      // The loop reads main's runs for itself, so only the per-run reads an agent's `runs` brings count here.
      expect(
        requestLog(log).filter(({ url }) =>
          /\/actions\/(?:runs|jobs)\//.test(new URL(url).pathname),
        ),
      ).toEqual([]);
    }, 60_000);
  });

  /** An agent can name another workflow to read runs of (#1682, #2370). */
  describe('runs of the workflow an agent names', () => {
    /** With `workflow` set, tf reads that workflow's runs instead of tests.yml's, so the tests-flaky agent can read flaky.yml (#1682). */
    test("A new run of an agent that names a workflow gets that workflow's runs", async () => {
      const { log } = await wiremockRequests();
      const cwd = await repoWith({
        'tests-flaky': {
          cron: YEARLY,
          label: 'flaky',
          runs: 1,
          workflow: 'flaky.yml',
        },
      });
      const flaky = {
        ...RUN,
        id: 9,
        conclusion: 'failure',
        display_title: 'Flaky (10)',
      };
      const github = fixture({
        [`${API}/actions/workflows/flaky.yml/runs.json`]: listing([flaky]),
        [`${API}/actions/runs/9/jobs.json`]: { total_count: 0, jobs: [] },
      });
      loop(cwd, github, log, 3000);
      await expect
        .poll(() => stateOf(cwd, 'tests-flaky'), poll)
        .toMatchObject({ state: 'not-started' });
      expect(readRuns(cwd, 'tests-flaky')).toMatchObject([
        { id: 9, displayTitle: 'Flaky (10)' },
      ]);
    }, 60_000);
  });

  /** Under trains, main gets no runs, so an agent can ask for the Train tests runs of train and the other trains instead (#2370). */
  describe('runs of trains', () => {
    const run = (
      id: number,
      branch: string,
      status: string,
      conclusion: string | null,
    ) => ({
      id,
      status,
      conclusion,
      created_at: `2026-12-09T0${id}:00:00Z`,
      head_sha: `sha${id}`,
      head_branch: branch,
      display_title: 'Train tests',
      html_url: `https://github.com/thekevinscott/twilightfactory/actions/runs/${id}`,
    });

    /** Newest first: a train still testing, a feeder whose jobs skip, a failed train, a passing split half and one more failed train. */
    const RUNS = [
      run(5, 'train', 'in_progress', null),
      run(4, 'issue-12', 'completed', 'skipped'),
      run(3, 'train', 'completed', 'failure'),
      run(2, 'split-40-a', 'completed', 'success'),
      run(1, 'train', 'completed', 'failure'),
    ];

    /**
     * Under trains nothing runs on main (#1924), so the tests-flaky agent found no runs and did nothing (#2087). tf lists
     * train-tests.yml's runs across branches and keeps the finished ones from train and the other trains, up to `runs`, each with
     * its branch.
     */
    test('A new run of an agent that asks for train runs gets the last finished Train tests runs of train and the other trains', async () => {
      const { log } = await wiremockRequests();
      const cwd = await repoWith({
        'tests-flaky': { cron: YEARLY, label: 'flaky', runs: 2, trains: true },
      });
      const github = fixture({
        [`${API}/actions/workflows/train-tests.yml/runs.json`]: listing(RUNS),
        [`${API}/actions/runs/3/jobs.json`]: { total_count: 0, jobs: [] },
        [`${API}/actions/runs/2/jobs.json`]: { total_count: 0, jobs: [] },
      });
      loop(cwd, github, log, 3000);
      await expect
        .poll(() => stateOf(cwd, 'tests-flaky'), poll)
        .toMatchObject({ state: 'not-started' });
      const runs = readRuns(cwd, 'tests-flaky');
      expect(runs).toMatchObject([
        { id: 3, conclusion: 'failure', headSha: 'sha3', headBranch: 'train' },
        {
          id: 2,
          conclusion: 'success',
          headSha: 'sha2',
          headBranch: 'split-40-a',
        },
      ]);
      expect(runs).toHaveLength(2);
    }, 60_000);
  });
});

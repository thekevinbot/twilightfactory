/** 03-issue/01-base, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import type { ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { expect } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe } from 'vitest';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { cpSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { test } from 'curtaincall-cli/vitest';

/**
 * An issue and its pull request share `.worktrees/issue-<N>`, and one agent at a time works there (#1489). tf reads the other
 * agent's state file from that worktree into each machine (#1537). Run through `tf run`, reading its journal and the
 * requests it sends; a second issue or pull request with no agent beside it shows a tick went by (#2370).
 */
describe('agent-lifecycle/shared-worktree-agents', () => {
  const API = 'api.github.com/repos/thekevinscott/twilightfactory';

  const children: ChildProcess[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) {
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
  const fixture = (answers: Record<string, unknown>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-shared-worktree-'));
    const all = {
      [`${API}/issues.json`]: [],
      [`${API}/pulls.json`]: [],
      [`${API}/actions/workflows/tests.yml/runs.json`]: {
        total_count: 0,
        workflow_runs: [],
      },
      'api.github.com/graphql.json': { data: {} },
      ...answers,
    };
    for (const [file, answer] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), JSON.stringify(answer));
    }
    return dir;
  };

  // A repo whose `.worktrees/issue-12` holds an agent at work, under `stateFile`.
  const workingIn = async (stateFile: string) => {
    const cwd = await gitRepo();
    git(
      cwd,
      'worktree',
      'add',
      '-q',
      path.join('.worktrees', 'issue-12'),
      '-b',
      'issue-12',
    );
    const file = path.join(cwd, '.worktrees', 'issue-12', stateFile);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ state: 'working', pid: process.pid, tries: 1 }),
    );
    return cwd;
  };

  // `tf run` in `cwd`, ticking every 200 ms. Returns its journal so far.
  const loop = (cwd: string, fixtureDir: string, log: string) => {
    const env = {
      ...process.env,
      ...wiremockEnv(fixtureDir, log, 'gho_shared_worktree'),

      TF_WATCH_MS: '200',
      TF_REFRESH_MS: '200',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(child);
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return () => output;
  };

  // Each start by the subagent's name, as the mod gives it: `issue #N` or `pr #N`.
  const startsOf = (journal: string) =>
    journal
      .split('\n')
      .filter(line => line.startsWith('agent: start '))
      .map(line => {
        const { kind, number } = JSON.parse(
          line.slice('agent: start '.length),
        ) as { kind: string; number: number };
        return `${kind} #${number}`;
      });

  const poll = { timeout: 30_000, interval: 50 };

  interface Sent {
    method: string;
    url: string;
    body: unknown;
  }

  const issue = (number: number) => ({
    number,
    node_id: `I_${number}`,
    title: `Issue ${number}`,
    body: '',
    html_url: `https://github.com/thekevinscott/twilightfactory/issues/${number}`,
    state: 'open',
    user: { login: 'kevin' },
    labels: [{ name: 'claim' }],
    comments: 0,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    closed_at: null,
  });

  /**
   * The agent implementor refuses to start beside a working agent (#1499), so the issue never writes a state file of its own, launches
   * nothing and writes nothing to GitHub. #13, claimed with no agent beside it, starts one, which marks the ticks.
   */
  test('A claimed issue starts no agent while its pull request agent works in the worktree', async () => {
    const { log } = await wiremockRequests();
    const cwd = await workingIn('.state/pr/agent.json');
    const journal = loop(
      cwd,
      fixture({
        [`${API}/issues.json`]: [issue(13), issue(12)],
        [`${API}/issues/12/comments.json`]: [],
        [`${API}/issues/13/comments.json`]: [],
      }),
      log,
    );
    await expect.poll(() => startsOf(journal()), poll).toContain('issue #13');
    expect(
      existsSync(path.join(cwd, '.worktrees/issue-12/.state/agent/agent.json')),
    ).toBe(false);
    expect(startsOf(journal())).not.toContain('issue #12');
    expect(
      (requestLog(log) as Sent[]).filter(
        ({ method, url }) => method !== 'GET' && /\/issues\/12\b/.test(url),
      ),
    ).toEqual([]);
  }, 60_000);
});

/** No agent starts on an epic from the pane (#1028). */
describe('agent-lifecycle/tf-mod-epic-no-agent', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const BAR = 'a start an agent';

  /**
   * The pr-pane/epics fixture has open epic #120 with sub-issues. Agents work sub-issues, never the epic, so a there
   * makes no worktree (#1028).
   */
  test("It leaves a off the bar on an epic's row, and a there starts no agent", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    const term = startClaude(
      terminal,
      cwd,
      mod,
      { ...wiremockEnv('pr-pane/epics', log, 'gho_epics') },
      { cols: 160 },
    );
    await expectTerminal(term.getByText(/#120 Nest the pane/)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    // The bar is drawn for an epic's row; the toast below names which.
    await expectTerminal(term.getByText('e expand')).toBeVisible({
      timeout: 15_000,
    });
    expect(term.getByText(BAR).cells).toEqual([]);
    term.write('a');
    // a on an epic claims it (#1134); its toast shows the key was handled.
    await expectTerminal(
      term.getByText(
        /tf: (?:claimed #120|couldn't claim #120|#120 not claimed)/,
      ),
    ).toBeVisible({ timeout: 15_000 });
    expect(existsSync(path.join(cwd, '.worktrees/issue-120'))).toBe(false);
  }, 60_000);
});

/**
 * An issue blocked by an open issue waits by design, and its row in the pane says so with an emoji of its own, so it
 * no longer looks like one waiting for pickup (#2165). GitHub's blocked-by links are the source. Read through `tf state` and
 * the review site's copy of the pane, which draws rows with the mod's own look (#2370).
 */
describe('oversight/blocked-row', () => {
  /** The pane's rows carry whether an open issue still blocks each one. */
  describe('A blocked issue in the pane', () => {
    /**
     * GitHub counts only open blockers, so a closed blocker leaves the row unblocked. In the fixture an open issue blocks #3,
     * and #4's only blocker has closed.
     */
    test('tf state marks an issue an open issue blocks', async () => {
      const cwd = await gitRepo();
      const env = startLoop(cwd, {
        ...process.env,
        ...wiremockEnv('pane-issues/list', undefined, 'gho_blocked'),
      });
      const { stdout } = await promisify(execFile)(
        cli[0],
        [...cli.slice(1), 'state', '--json'],
        { cwd, env, encoding: 'utf8' },
      );
      const rows: { number: number; blocked?: true }[] =
        JSON.parse(stdout).issues;
      expect(
        rows
          .filter(({ number }) => number === 3 || number === 4)
          .map(({ number, blocked }) => ({ number, blocked })),
      ).toEqual([
        { number: 4, blocked: undefined },
        { number: 3, blocked: true },
      ]);
    }, 60_000);
  });
});

/**
 * GitHub's count of open blockers on an issue decides whether the pane marks it blocked, read from tf's loop as the mod does
 * (#2165, #2378). GitHub keeps counting a closed blocker in its total, so only the open count may mark a row.
 */
describe('oversight/state/blocked-count', () => {
  const ISSUES =
    'api.github.com/repos/thekevinscott/twilightfactory/issues.json';

  // The epics fixture, with #90 blocked by one open issue and #122 by one that has closed.
  const withBlockers = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-blocked-count-'));
    cpSync(
      fileURLToPath(
        new URL('../../../fixtures/pr-pane/epics', import.meta.url),
      ),
      dir,
      { recursive: true },
    );
    const file = path.join(dir, ISSUES);
    const summary = (open: number) => ({
      issue_dependencies_summary: {
        blocked_by: open,
        total_blocked_by: 1,
        blocking: 0,
        total_blocking: 0,
      },
    });
    const issues: { number: number }[] = JSON.parse(readFileSync(file, 'utf8'));
    for (const issue of issues) {
      const counts = { 90: summary(1), 122: summary(0) }[issue.number];
      if (counts) {
        Object.assign(issue, counts);
      }
    }
    writeFileSync(file, JSON.stringify(issues));
    return dir;
  };

  /** #90 has one open blocker and is marked blocked. #122's only blocker closed, so it is not, and neither is #120, with none. */
  test('The pane marks an issue blocked only while GitHub counts an open blocker on it', async () => {
    const cwd = await gitRepo();
    const env = startLoop(cwd, {
      ...process.env,
      ...wiremockEnv(withBlockers(), undefined, 'gho_blocked_count'),
    });
    const { stdout } = await promisify(execFile)(
      cli[0],
      [...cli.slice(1), 'pane', '--json'],
      { cwd, env, encoding: 'utf8' },
    );
    const issues: {
      number: number;
      blocked?: boolean;
      subIssues?: { number: number; blocked?: boolean }[];
    }[] = JSON.parse(stdout).state.issues;
    const rows = [
      ...issues,
      ...issues.flatMap(({ subIssues = [] }) => subIssues),
    ];
    const blocked = (number: number) =>
      rows.find(row => row.number === number)?.blocked ?? false;
    expect({ 90: blocked(90), 120: blocked(120), 122: blocked(122) }).toEqual({
      90: true,
      120: false,
      122: false,
    });
  }, 60_000);
});

/** 07-scheduled/04-agent, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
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
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';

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
   * A scheduled run uses the same agent machine as issues and PRs, so restarts and delivery work the same way. The subagent
   * is named after the agent, not an issue or PR number, so the mod can find and track it. An agent.json that names a
   * model passes it on, so the mod launches the subagent on it (#1925).
   */
  test('The tick after a new run asks the mod for a subagent named by its agent, on the model its agent.json names', async () => {
    const { log } = await wiremockRequests();
    const cwd = await repoWith({
      qa: { cron: YEARLY },
      review: { cron: YEARLY, model: 'claude-opus-5-5' },
    });
    const journal = loop(cwd, fixture(), log);
    const startOf = (name: string) =>
      starts(journal()).find(request => request.name === name);
    await expect.poll(() => startOf('qa'), poll).toBeDefined();
    const dir = worktree(cwd, 'qa');
    expect(startOf('qa')).toEqual({
      kind: 'agent',
      name: 'qa',
      dir,
      stateFile: path.join(dir, STATE_FILE),
    });
    await expect
      .poll(() => startOf('review'), poll)
      .toMatchObject({
        kind: 'agent',
        name: 'review',
        model: 'claude-opus-5-5',
      });
  }, 60_000);
});

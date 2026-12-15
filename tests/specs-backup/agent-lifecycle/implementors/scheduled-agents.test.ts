/**
 * tf's loop runs the scheduled machine for each agent in agents/<name>/ and starts its runs through the agent machine
 * (#1125, packages/state-machines/scheduled/README.md). Each spec runs `tf run` on a repo of its own with agents on
 * origin/main and a fixture folder it builds, then reads what the loop did to the worktree, its journal and GitHub
 * (#2370).
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { wiremockEnv, wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, runtimeDir } from '../../../utils/tf.ts';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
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
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, encoding: 'utf8' }).trim();

const runs = (workflowRuns: unknown[] = []) => ({ total_count: workflowRuns.length, workflow_runs: workflowRuns });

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
    writeFileSync(path.join(cwd, 'agents', name, 'agent.json'), JSON.stringify({ name, label: name, ...config }));
    writeFileSync(path.join(cwd, 'agents', name, 'system.md'), `The ${name} agent.\n`);
  }
  git(cwd, 'add', 'agents');
  git(cwd, 'commit', '-q', '-m', 'agents');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return cwd;
};

const worktree = (cwd: string, name: string) => path.join(cwd, '.worktrees', `agent-${name}`);

const stateOf = (cwd: string, name: string) => {
  const file = path.join(worktree(cwd, name), STATE_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
};

// What an earlier run left behind: its worktree on agent-<name> from main, and its state file.
const ranBefore = (cwd: string, name: string, state: object) => {
  const dir = worktree(cwd, name);
  git(cwd, 'worktree', 'add', '-q', '--no-track', dir, '-b', `agent-${name}`, 'origin/main');
  mkdirSync(path.dirname(path.join(dir, STATE_FILE)), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(state));
  return dir;
};

const loopEnv = (fixtureDir: string, log: string, every = 200, runtime = runtimeDir()) => ({
  ...process.env,
  ...wiremockEnv(fixtureDir, log, 'gho_scheduled'),

  TF_WATCH_MS: String(every),
  TF_REFRESH_MS: String(every),
  XDG_RUNTIME_DIR: runtime,
});

// `tf run` in `cwd`, ticking every `every` ms. Returns its journal so far.
const loop = (cwd: string, fixtureDir: string, log: string, every = 200, runtime = runtimeDir()) => {
  const env = loopEnv(fixtureDir, log, every, runtime);
  const child = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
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

/** Reads this repo's own agents/ folder, so a real agent dropping off the schedule fails here. */
test('This repo schedules its qa agent', () => {
  const config = JSON.parse(readFileSync(path.join(ROOT, 'agents/qa/agent.json'), 'utf8'));
  expect(config).toMatchObject({ name: 'qa', cron: expect.any(String) });
  expect(config.disabled).toBeUndefined();
});

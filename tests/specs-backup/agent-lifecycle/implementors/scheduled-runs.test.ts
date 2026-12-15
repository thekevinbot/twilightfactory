/**
 * Agents get GitHub data from tf, never the gh CLI (#1395). An agent whose agent.json asks for `runs` finds the last
 * tests runs, their jobs and the jobs' logs in its worktree when its run starts: main's tests.yml runs by default, the
 * runs of the workflow it names (#1682), or with `trains` the finished Train tests runs of train and the other trains
 * (#2087). Each spec runs `tf run` on a repo of its own and reads the files its agent's new run gets (#2370).
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { wiremockEnv, wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, runtimeDir } from '../../../utils/tf.ts';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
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
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, encoding: 'utf8' }).trim();

// Each key a file under the fixture folder, each value its JSON answer.
const fixture = (answers: Record<string, unknown> = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-scheduled-fixture-'));
  const all = {
    [`${API}/issues.json`]: [],
    [`${API}/pulls.json`]: [],
    // Main's head: the loop reads it each tick, and without an answer no agent's step runs.
    [`${API}/commits/HEAD.json`]: { sha: 'abc' },
    [`${API}/actions/workflows/tests.yml/runs.json`]: { total_count: 0, workflow_runs: [] },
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

// `tf run` in `cwd`, ticking every `every` ms. Returns its journal so far.
const loop = (cwd: string, fixtureDir: string, log: string, every = 200) => {
  const env = {
    ...process.env,
    ...wiremockEnv(fixtureDir, log, 'gho_scheduled'),

    TF_WATCH_MS: String(every),
    TF_REFRESH_MS: String(every),
    XDG_RUNTIME_DIR: runtimeDir(),
  };
  const child = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
const JOB = { id: 70, name: 'budget', status: 'completed', conclusion: 'success', started_at: '2026-12-07T01:00:00Z', completed_at: '2026-12-07T01:05:00Z' };
const SPEED = { cron: YEARLY, label: 'speed', runs: 2 };
const TESTS_RUNS = `${API}/actions/workflows/tests.yml/runs`;

const listing = (runs: unknown[]) => ({ total_count: runs.length, workflow_runs: runs });

const readRuns = (cwd: string, name: string, file = 'runs.json') => JSON.parse(readFileSync(path.join(worktree(cwd, name), '.state/runs', file), 'utf8'));

/** By default a scheduled agent that asks for runs reads main's tests.yml runs, their jobs and logs (#1564, #2370). */
describe('runs of tests.yml on main', () => {

  /** Reads the repo's real tests-speed config, so dropping `runs` from it fails here and not in a silent empty run. */
  test('The tests-speed agent asks for runs', () => {
    const config = JSON.parse(readFileSync(path.join(ROOT, 'agents/tests-speed/agent.json'), 'utf8'));
    expect(config.runs).toBeGreaterThan(0);
  });
});

/** An agent can name another workflow to read runs of (#1682, #2370). */
describe('runs of the workflow an agent names', () => {
});

/** Under trains, main gets no runs, so an agent can ask for the Train tests runs of train and the other trains instead (#2370). */
describe('runs of trains', () => {
  const run = (id: number, branch: string, status: string, conclusion: string | null) => ({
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
});

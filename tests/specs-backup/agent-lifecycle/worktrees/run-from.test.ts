/** The retired `run_from = "green"` setting moves no green branch and makes no green worktree (#1698). Both specs run tf itself (#2370). */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { test } from 'curtaincall-cli/vitest';
import { wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { startTf, waitForStatus } from '../../../utils/tf.ts';

const REPO = 'api.github.com/repos/thekevinscott/twilightfactory';
const RUNS = `${REPO}/actions/workflows/tests.yml/runs.json`;
const REFS = `${REPO}/git/refs/heads`;

// A copy of `fixture` whose newest tests run on main is green on `sha`, and where GitHub takes a move of the green branch (#1698).
const greenFixture = (fixture: string, sha: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-green-'));
  cpSync(fileURLToPath(new URL(`../../../fixtures/${fixture}`, import.meta.url)), dir, { recursive: true });
  const green = {
    id: 9,
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-01-01T00:00:00Z',
    run_started_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:10:00Z',
    head_sha: sha,
    display_title: 'Tests (plain)',
    html_url: 'https://github.com/thekevinscott/twilightfactory/actions/runs/9',
  };
  mkdirSync(path.dirname(path.join(dir, RUNS)), { recursive: true });
  writeFileSync(path.join(dir, RUNS), JSON.stringify({ total_count: 1, workflow_runs: [green] }));
  mkdirSync(path.join(dir, REFS), { recursive: true });
  writeFileSync(path.join(dir, REFS, 'green.json'), JSON.stringify({ ref: 'refs/heads/green', object: { sha, type: 'commit' } }));
  return dir;
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, encoding: 'utf8' }).trim();

// Main's upstream is a local bare repo two commits past it, so a fetch works without a network. The first of them is
// green, the second untested.
const behind = async (config: string) => {
  const root = await buildBehind(config);
  const [green, head] = git(path.join(root, 'upstream.git'), 'rev-parse', 'main~1', 'main').split('\n');
  return { repo: path.join(root, 'repo'), green, head };
};

const buildBehind = (config: string) => {
  const root = mkdtempSync(path.join(tmpdir(), 'tf-green-'));
  const repo = path.join(root, 'repo');
  const bare = path.join(root, 'upstream.git');
  const clone = path.join(root, 'clone');
  for (const dir of [repo, bare, clone]) {
    mkdirSync(dir);
  }
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, '.twilightfactory.toml'), config);
  git(repo, 'add', '.twilightfactory.toml');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/thekevinscott/twilightfactory.git');
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(repo, 'push', '-q', bare, 'main');
  git(clone, 'clone', '-q', bare, '.');
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'passed its tests');
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'not tested yet');
  git(clone, 'push', '-q', 'origin', 'main');
  git(repo, 'remote', 'add', 'upstream', bare);
  git(repo, 'config', 'branch.main.remote', 'upstream');
  git(repo, 'config', 'branch.main.merge', 'refs/heads/main');
  return root;
};

const startIn = async (terminal: Parameters<typeof startTf>[0], repo: string, green: string) => {
  const requests = await wiremockRequests();
  const fixture = greenFixture('claude-code/up-empty', green);
  const { term } = await startTf(terminal, { fixture, log: requests.log, cwd: repo, cols: 160, env: { GH_TOKEN: 'gho_worktrees', TF_POLL_MS: '50' } });
  return { term, requests: () => requestLog(requests.log) };
};

const refWrites = (requests: { method: string; url: string }[]) => requests.filter(({ method, url }) => method !== 'GET' && url.includes('/git/refs'));

/** tf runs from main now that main only moves on a passing train (#1810). An old config must not bring back the green worktree or its ref writes on GitHub. */
test('With run_from = "green" left in the config, tf moves no green branch and makes no green worktree', async ({ terminal }) => {
  const { repo, green, head } = await behind('run_from = "green"\n');
  const { term, requests } = await startIn(terminal, repo, green);
  await waitForStatus(term, `tf: pulled main to ${head.slice(0, 7)}`);
  expect(existsSync(path.join(repo, '.worktrees/green'))).toBe(false);
  expect(refWrites(requests())).toEqual([]);
});

/** Loading the config warns about `run_from`, so a repository with the old key learns it does nothing. */
test('run_from is an unknown key in the config', async ({ terminal }) => {
  const { repo, green } = await behind('run_from = "green"\n');
  const { term } = await startIn(terminal, repo, green);
  await waitForStatus(term, /⚠ \.twilightfactory\.toml: unknown key run_from/);
});

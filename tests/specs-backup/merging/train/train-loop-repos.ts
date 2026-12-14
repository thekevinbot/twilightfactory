import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The bare origin, author and tf checkout the train specs drive (#2370).

export const repo = 'thekevinscott/twilightfactory';

export const gitIn = (cwd: string, env: NodeJS.ProcessEnv, args: string[]) =>
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

export const git = (cwd: string, ...args: string[]) => gitIn(cwd, process.env, args);

export const commit = (cwd: string, file: string, env: NodeJS.ProcessEnv = process.env) => {
  writeFileSync(path.join(cwd, file), `${file}\n`);
  git(cwd, 'add', file);
  gitIn(cwd, env, ['commit', '-q', '-m', file]);
  return git(cwd, 'rev-parse', 'HEAD');
};

// Pushes a pull request's head as GitHub keeps it, and as its branch for an agent's worktree.
export const pushPull = (author: string, number: number, head: string) => {
  git(author, 'push', '-q', '--force', 'origin', `${head}:refs/pull/${number}/head`, `${head}:refs/heads/issue-${number}`);
};

// A bare origin and an author repo with main and one branch per pull request, in `root`.
const buildOrigin = (root: string, pulls: number[], env: NodeJS.ProcessEnv) => {
  const origin = path.join(root, 'github.com', `${repo}.git`);
  const author = path.join(root, 'author');
  mkdirSync(origin, { recursive: true });
  mkdirSync(author);
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  git(author, 'init', '-q', '-b', 'main');
  git(author, 'remote', 'add', 'origin', origin);
  const main = commit(author, 'base.txt', env);
  git(author, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  const heads: Record<number, string> = {};
  for (const number of pulls) {
    git(author, 'checkout', '-q', '-B', `issue-${number}`, main);
    heads[number] = commit(author, `pull-${number}.txt`, env);
    pushPull(author, number, heads[number]);
  }
  git(author, 'checkout', '-q', 'main');
  return { origin, author, main, heads };
};

const cloneCheckout = (root: string, origin: string, checkout: string) => {
  git(root, 'clone', '-q', origin, checkout);
  git(checkout, 'config', 'commit.gpgsign', 'false');
};

// A checkout a shared loop already runs in, brought to origin as a fresh clone would be: tf's worktrees, branches, refs
// and files from the last test go (#3669).
const resetCheckout = (checkout: string) => {
  git(checkout, 'fetch', '-q', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*');
  git(checkout, 'checkout', '-q', '-f', '-B', 'main', 'origin/main');
  git(checkout, 'clean', '-qffdx');
  git(checkout, 'worktree', 'prune');
  for (const branch of git(checkout, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n')) {
    if (branch !== 'main') {
      git(checkout, 'branch', '-q', '-D', branch);
    }
  }
  for (const ref of git(checkout, 'for-each-ref', '--format=%(refname)', 'refs/tf/').split('\n')) {
    if (ref !== '') {
      git(checkout, 'update-ref', '-d', ref);
    }
  }
};

// Origin and author rebuilt in a root a shared loop runs in; its checkout, where the loop runs, is kept and reset. All
// else the last test left in the root, such as another clone, goes.
const reposIn = (root: string, pulls: number[], merge: string, env: NodeJS.ProcessEnv) => {
  for (const entry of readdirSync(root)) {
    if (entry !== 'checkout') {
      rmSync(path.join(root, entry), { recursive: true, force: true });
    }
  }
  const { origin, author, main, heads } = buildOrigin(root, pulls, env);
  const checkout = path.join(root, 'checkout');
  if (existsSync(checkout)) {
    resetCheckout(checkout);
  } else {
    cloneCheckout(root, origin, checkout);
  }
  writeFileSync(path.join(checkout, '.twilightfactory.toml'), `merge = "${merge}"\n`);
  return { root, origin, author, checkout, main, heads };
};

// origin's path ends in github.com/<repo>.git, so tf reads its repo from the remote as it does from GitHub's. With
// `committed`, every commit is dated then, as a pull request that has waited since. In `shared` when given, rebuilt
// there, as for a loop shared by a file's tests (#3669).
export const repos = async (pulls: number[], merge = 'train', { shared, committed }: { shared?: string; committed?: Date } = {}) => {
  const env = committed ? { ...process.env, GIT_COMMITTER_DATE: committed.toISOString() } : process.env;
  const root = shared ?? mkdtempSync(path.join(tmpdir(), 'tf-train-'));
  const made = reposIn(root, pulls, merge, env);
  return { ...made, heads: { ...made.heads } };
};

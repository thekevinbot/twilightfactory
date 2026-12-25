import { appendFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openPull } from './train.ts';
import { git, land, pushCommit, type trainCheckout } from './train-git.ts';

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// Makes main track origin's, as a clone does, so tf pulls it.
export const trackMain = ({ cwd }: Checkout) =>
  appendFileSync(
    path.join(cwd, '.git/config'),
    '[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n',
  );

// A new branch at origin's main in .worktrees/<branch>, as tf makes one for an agent.
export const newWorktree = ({ cwd }: Checkout, branch: string) => {
  const dir = path.join(cwd, '.worktrees', branch);
  git(cwd, 'worktree', 'add', '-q', dir, '-b', branch, 'origin/main');
  return dir;
};

// A branch with a commit of its own, pushed to origin and checked out in .worktrees/<branch>.
export const pushedWorktree = (
  { cwd, main }: Checkout,
  branch: string,
  from = main,
) => {
  const head = pushCommit(cwd, from, `refs/heads/${branch}`, `${branch}.txt`);
  const dir = path.join(cwd, '.worktrees', branch);
  git(cwd, 'worktree', 'add', '-q', dir, '-b', branch, head);
  return { dir, head };
};

// The same, its commit landed on main.
export const mergedWorktree = (checkout: Checkout, branch: string) => {
  const { dir, head } = pushedWorktree(checkout, branch);
  land(checkout.cwd, head, `Merge ${branch}`);
  return dir;
};

// Pull request `number` on `branch`, closed, as the sync writes it. The number is what tf's lines name.
export const closedPull = (
  { repo, main }: Checkout,
  number: number,
  branch: string,
  merged = true,
) => ({
  [`pull-requests/${number}.json`]: openPull(repo, number, branch, main, {
    state: merged ? 'merged' : 'closed',
    closedAt: '2026-12-14T02:00:00Z',
    mergedAt: merged ? '2026-12-14T02:00:00Z' : null,
  }),
});

// The state file an agent keeps in its worktree.
export const agentState = (dir: string, file: string, state: object) => {
  const at = path.join(dir, '.state', file);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  writeFileSync(at, JSON.stringify(state));
};

// The worktrees and branches left in the checkout, main aside.
export const left = (cwd: string) => {
  const folders = readdirSync(path.join(cwd, '.worktrees')).toSorted();
  const branches = git(cwd, 'branch', '--format=%(refname:short)')
    .split('\n')
    .filter(branch => branch !== 'main');
  return {
    folders,
    branches,
    // The folder goes a moment before the branch.
    exists: (name: string) => folders.includes(name) || branches.includes(name),
  };
};

// What tf printed about its worktrees and its pull of main, in order of the text.
export const notices = (output: string, about: RegExp) =>
  output
    .split('\n')
    .filter(line => about.test(line))
    .toSorted();

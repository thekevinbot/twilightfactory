import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { dated } from './train-git.ts';

// A push at `at` to `branch`, made from main unless it exists: one commit writing `lines` lines. Returns its head.
export const pushed = (cwd: string, branch: string, at: string, lines = 1) => {
  const git = (...args: string[]) => dated(cwd, new Date(at), ...args);
  if (git('branch', '--list', branch)) {
    git('checkout', '-q', branch);
  } else {
    git('checkout', '-q', '-b', branch, 'main');
  }
  const file = `${branch}.txt`;
  writeFileSync(
    path.join(cwd, file),
    Array.from({ length: lines }, (_, line) => `${at} ${line}\n`).join(''),
  );
  git('add', file);
  git('commit', '-q', '-m', branch);
  git('checkout', '-q', 'main');
  return git('rev-parse', branch);
};

// Lands `branch` on main and origin/main at `at` as pull request `pull`, as GitHub merges one.
export const landed = (
  cwd: string,
  branch: string,
  pull: number,
  at: string,
) => {
  const git = (...args: string[]) => dated(cwd, new Date(at), ...args);
  git(
    'merge',
    '-q',
    '--no-ff',
    '-m',
    `Merge pull request #${pull} from thekevinbot/${branch}`,
    branch,
  );
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
};

// A pull request pushed and landed on its own at `at`.
export const merged = (
  cwd: string,
  branch: string,
  pull: number,
  at: string,
  lines = 1,
) => {
  pushed(cwd, branch, at, lines);
  landed(cwd, branch, pull, at);
};

// A train `branch` tf built from main at `at`: each rider's merge subject, and the branch or commit it merged. Returns
// its head.
export const trained = (
  cwd: string,
  branch: string,
  riders: [subject: string, head: string][],
  at: string,
) => {
  const git = (...args: string[]) => dated(cwd, new Date(at), ...args);
  git('checkout', '-q', '-b', branch, 'main');
  for (const [subject, head] of riders) {
    git('merge', '-q', '--no-ff', '-m', subject, head);
  }
  git('checkout', '-q', 'main');
  return git('rev-parse', branch);
};

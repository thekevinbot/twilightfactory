import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { commit, type Finished, finishedInHook } from './delivery.ts';
import { git } from './train-git.ts';

export const PUSH_REFRESH_MS = 100;
export const BRANCH = 'issue-12';

// The agent's first commit, pushed, with pull request #40 open on it, then `next` on top.
export const pushedOnce = (
  next: (dir: string) => void,
  options: Omit<Finished, 'commits' | 'open' | 'agent' | 'refreshMs'> = {},
  message = 'Keep a tab picked while the issue loads',
) => {
  let pushed = '';
  return finishedInHook({
    refreshMs: PUSH_REFRESH_MS,
    ...options,
    agent: 'pull',
    commits: dir => {
      pushed = commit(dir, 'tab.ts', 'keep the tab\n', message);
      git(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
      next(dir);
    },
    open: () => pushed,
  });
};

// Someone else's commit on the remote branch, which the agent's worktree hasn't fetched.
export const theirs = (
  cwd: string,
  origin: string,
  file: string,
  text: string,
) => {
  const other = path.join(path.dirname(cwd), 'other');
  git(path.dirname(cwd), 'clone', '-q', '-b', BRANCH, origin, other);
  const sha = commit(other, file, text, 'Their change');
  git(other, 'push', '-q', 'origin', BRANCH);
  return sha;
};

export const stateOf = (file: string) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;

export const starts = (output: string) =>
  [...output.matchAll(/^agent: start (?<request>.*)$/gm)].filter(
    ([, request]) => JSON.parse(request ?? '{}').number === 40,
  ).length;

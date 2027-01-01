import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { commit, type Finished, finished } from './delivery.ts';
import { git } from './train-git.ts';
import { until } from './until.ts';

export const BRANCH = 'issue-12';

// The agent's first commit, pushed, with pull request #40 open on it, then `next` on top.
export const pushedOnce = (
  next: (dir: string) => void,
  options: Omit<Finished, 'commits' | 'open' | 'agent'> = {},
  message = 'Keep a tab picked while the issue loads',
) => {
  let pushed = '';
  return finished({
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

// What tf printed before it asked for the agent. A finished look at a pull request prints `watching: …`, and the next
// one can be a minute away.
export const beforeStart = (output: string) =>
  output.split(/^agent: start /m)[0];

export const looked = (number: number) =>
  `watching: agent end of pull request #${number}\n`;

// Whether tf looked at pull request #40 once more after the look it was in. Someone renames it, which asks nothing of tf
// but that look.
export const lookedAgain = async ({
  cwd,
  loop,
}: Pick<Awaited<ReturnType<ReturnType<typeof finished>>>, 'cwd' | 'loop'>) => {
  const looks = () => loop.output().split(looked(40)).length - 1;
  await until(() => looks() > 0);
  const before = looks();
  const file = path.join(cwd, '.twilightfactory/pull-requests/40.json');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...stored, title: 'Renamed' }));
  return until(() => looks() > before);
};

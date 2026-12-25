/**
 * A pull request's agent can finish without resolving its conflict, as when a hook refuses its merge of main. Nothing
 * on the pull request changes then, so tf gives it another go once some time has passed, each wait twice the last, up
 * to 8 hours, so one that can't be resolved doesn't start an agent all day (#1865).
 */
import { utimesSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { mainRun } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';
import { dated, git } from '../../../utils/train-git.ts';
import { settledAfter } from '../../../utils/until.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';
import { agentState } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

// Pull requests whose agents finished with nothing that many minutes ago, after that many tries.
const finished = [
  { number: 41, tries: 1, minutes: 31 },
  { number: 42, tries: 1, minutes: 29 },
  { number: 43, tries: 3, minutes: 121 },
  { number: 44, tries: 3, minutes: 119 },
  { number: 45, tries: 9, minutes: 481 },
  { number: 46, tries: 9, minutes: 479 },
];

const conflicting = given(async () => {
  const { cwd, sha } = tf();
  // Main moving would start an agent by itself, so it last moved before any of them ran.
  const main = dated(
    cwd,
    minutesAgo(1000),
    'commit-tree',
    'HEAD^{tree}',
    '-m',
    'init',
  ).trim();
  git(cwd, 'update-ref', 'refs/remotes/origin/main', main);
  for (const { number, tries, minutes } of finished) {
    const branch = `issue-${number}`;
    const dir = path.join(cwd, '.worktrees', branch);
    git(cwd, 'update-ref', `refs/remotes/origin/${branch}`, sha);
    git(cwd, 'worktree', 'add', '-q', '--no-track', dir, '-b', branch, sha);
    agentState(dir, 'pr/agent.json', {
      state: 'complete',
      tries,
      seen: minutesAgo(minutes + 5).toISOString(),
      finished: true,
    });
    const at = minutesAgo(minutes);
    utimesSync(path.join(dir, '.state/pr/agent.json'), at, at);
  }
  return Promise.resolve({
    'runs/1.json': mainRun(1, sha),
    ...Object.fromEntries(
      finished.map(({ number }) => [
        `pull-requests/${number}.json`,
        openPull(repo, number, `issue-${number}`, sha, {
          mergeable: 'conflicting',
        }),
      ]),
    ),
    'merge-states.json': {
      pullRequests: finished.map(({ number }) => ({
        number,
        head: sha,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
      })),
    },
  });
});

/**
 * The first wait is 30 minutes, the third 2 hours, and none is longer than 8 hours. Of each two pull requests here, one
 * is a minute past its wait and gets its agent, and the other has a minute left and gets none.
 */
test('An agent that finished with the conflict still there starts again once its wait is over', async () => {
  const { seed, output, starts } = tf();
  await seed(conflicting());
  expect(await settledAfter(output, /^agent: start /m)).toBe(true);
  expect(
    starts()
      .map(({ number }) => number)
      .toSorted(),
  ).toEqual([41, 43, 45]);
});

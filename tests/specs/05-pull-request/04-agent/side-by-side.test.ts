/**
 * tf looks at every open pull request at once. Taking them in turn, one whose agent was slow to start held up all the
 * others: with no Claude Code open to start it, for ten seconds each (#3396).
 */
import { expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { mainRun } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const numbers = [41, 42, 43];
// Nothing starts the agents tf asks for.
const tf = warmLoop(repo, { answers: false });

const conflicting = given(() => {
  const { cwd, sha } = tf();
  for (const number of numbers) {
    git(cwd, 'update-ref', `refs/remotes/origin/issue-${number}`, sha);
  }
  return Promise.resolve({
    'runs/1.json': mainRun(1, sha),
    ...Object.fromEntries(
      numbers.map(number => [
        `pull-requests/${number}.json`,
        openPull(repo, number, `issue-${number}`, sha, {
          mergeable: 'conflicting',
        }),
      ]),
    ),
    'merge-states.json': {
      pullRequests: numbers.map(number => ({
        number,
        head: sha,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
      })),
    },
  });
});

/** Each of the three conflicts with main, so each needs an agent, and none of the three ever gets going. */
test('An agent that never starts does not hold up the other pull requests’', async () => {
  const { seed, starts } = tf();
  await seed(conflicting());
  await until(() => starts().length >= numbers.length);
  expect(
    starts()
      .map(({ number }) => number)
      .toSorted(),
  ).toEqual(numbers);
});

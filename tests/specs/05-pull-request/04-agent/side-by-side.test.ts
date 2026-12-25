/**
 * tf looks at every open pull request at once. Taking them in turn, one whose agent was slow to start held up all the
 * others: with no Claude Code open to start it, for ten seconds each (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { mainRun } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
// Nothing starts the agents tf asks for.
const tf = warmLoop(repo, { answers: false });

// Open pull requests that conflict with main, as tf's store holds them.
const conflicting = (numbers: number[]) => {
  const { cwd, sha } = tf();
  for (const number of numbers) {
    git(cwd, 'update-ref', `refs/remotes/origin/issue-${number}`, sha);
  }
  return {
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
  };
};

const asked = () =>
  tf()
    .starts()
    .map(({ number }) => number)
    .toSorted();

/** All three conflict from the start, so tf looks at them in one go. */
describe('Three pull requests that need an agent at once', () => {
  given(async () => {
    await tf().seed(conflicting([41, 42, 43]));
    await until(() => asked().length > 0);
  });

  /** None of the three agents ever gets going, and tf still asks for each. */
  test('An agent that never starts does not hold up the other pull requests’', async () => {
    await until(() => asked().length >= 3);
    expect(asked()).toEqual([41, 42, 43]);
  });
});

/** tf hears of this one while it is still waiting for the first one's agent, which is when a shared queue shows. */
describe('A pull request that needs an agent while another’s is starting', () => {
  const both = given(async () => {
    const files = conflicting([41, 42]);
    await tf().seed(conflicting([41]));
    await until(() => asked().includes(41));
    return files;
  });

  /** The first agent never starts, so waiting for it would take ten seconds. */
  test('Its agent does not wait for the other’s to start', async () => {
    await tf().seed(both());
    await until(() => asked().includes(42));
    expect(asked()).toEqual([41, 42]);
  });
});

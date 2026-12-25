/**
 * A train with nothing left to carry: its lone rider failed it, closed or merged. It holds nothing beyond main, so tf
 * closes its pull request and the next train starts fresh (#2065, #2379). Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  land,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import {
  closedPullOn,
  commitsOn,
  looksAgain,
  openedPulls,
} from '../../../utils/train-outcome.ts';
import { until } from '../../../utils/until.ts';
import { closedPull } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const failed = { status: 'completed', conclusion: 'failure' };

// Whether tf closed train #40's pull request and put `train` back on main. It closes before it pushes, so the new train
// shows a moment after.
const emptied = (
  { branch, main }: Awaited<ReturnType<typeof trainCheckout>>,
  github: Awaited<ReturnType<typeof startTrain>>['github'],
) =>
  until(
    async () => (await closedPullOn(github, 40)) && branch('train') === main,
  );

/**
 * A train with nothing to carry, as when its lone rider is held as the culprit on a quiet repo, holds nothing beyond
 * main. Whether GitHub closes a pull request whose head equals its base is unconfirmed, so tf closes it: an empty
 * train pull request left open would sit with no tests, and the culprit's fix would wait on it (#2065).
 */
describe('An empty train', () => {
  // The train #12 rode alone, pushed before tf looks.
  const rode = given(async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd, main, heads } = checkout;
    return { checkout, sha: pushTrain(cwd, main, heads, 'train') };
  });

  /** With the culprit held and nothing else waiting, the train is rebuilt on main and tf closes its pull request. */
  test('It empties the train and closes its pull request when its lone rider failed it and is held', async () => {
    const { checkout, sha } = rode();
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { number: 40, head: 'train', sha },
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', sha, failed),
    });
    expect(await emptied(checkout, github)).toBe(true);
  });

  /** The open train's only rider closed, so its rebuild merges nothing and leaves nothing out (#2379). */
  test('It closes the open train pull request once its only rider closed, and opens none', async () => {
    const { checkout, sha } = rode();
    const { github, output } = await startTrain(checkout, {
      ...trainStore(checkout, [{ number: 40, head: 'train', sha }]),
      'runs/7.json': trainRun(repo, 7, 'train', sha, failed),
    });
    expect(await emptied(checkout, github)).toBe(true);
    expect(
      await looksAgain(
        checkout.cwd,
        output,
        closedPull(checkout, 40, 'train', false),
      ),
    ).toBe(true);
    expect(await openedPulls(github)).toEqual([]);
  });
});

/** Its only rider is already in main, as when another train landed it, and the run was cancelled (#2232, #2462). */
describe('A train whose only rider merged', () => {
  const landed = given(async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd, heads } = checkout;
    const sha = pushTrain(cwd, checkout.main, heads);
    const main = land(cwd, heads.get(12) ?? '', 'Merge pull request #12');
    return { checkout: { ...checkout, main }, sha };
  });

  /** There is nothing to test, so the pull request closes and no other opens (#2379). */
  test('It closes the open train pull request once its only rider merged into main, and opens none', async () => {
    const { checkout, sha } = landed();
    const { github, output } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { number: 40, head: 'train', sha },
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', sha, {
        status: 'completed',
        conclusion: 'cancelled',
      }),
    });
    expect(await emptied(checkout, github)).toBe(true);
    expect(
      await looksAgain(
        checkout.cwd,
        output,
        closedPull(checkout, 40, 'train', false),
      ),
    ).toBe(true);
    expect(await openedPulls(github)).toEqual([]);
  });
});

/** #12 failed a train alone and is held as its culprit, `train` is empty, and #12 has a new head (#2065). */
describe("A held culprit's fix", () => {
  const fixed = given(async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd, main, heads } = checkout;
    pushTrain(cwd, main, heads, 'culprit-12');
    pushTrain(cwd, main, new Map());
    const from = heads.get(12) ?? '';
    const sha = pushCommit(cwd, from, 'refs/pull/12/head', 'fix-12.txt');
    return { checkout, sha };
  });

  /** Once the empty train's pull request is closed, the culprit's pushed fix rides the next train. */
  test("It puts a held culprit's pushed fix on a train once the empty train's pull request is closed", async () => {
    const { checkout, sha } = fixed();
    await startTrain(
      checkout,
      trainStore(checkout, [{ ...feeder(checkout, 12), sha }]),
    );
    expect(
      await until(() => commitsOn(checkout.origin, 'train').has(sha)),
    ).toBe(true);
  });
});

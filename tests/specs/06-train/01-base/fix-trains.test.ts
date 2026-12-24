/**
 * Fix trains behind main. Each fix train that lands moves main and leaves the others behind it. Main doesn't require
 * branches up to date, so tf leaves a fix train where it is: one still running keeps its run, one that passed lands as
 * it is, and one that failed alone names its culprit rather than being tested again (#2231, #2320, #2462). Read from
 * the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import {
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const FIX_PR = 41;

// Fix train `name` of `pulls`, open as pull request #41 with one run on its head, and main moved on under it unless
// `onMain`. `mergeable` is GitHub's word on #41 against main.
const fixTrain = async (
  name: string,
  pulls: number[],
  run: { status: string; conclusion: string | null },
  { onMain = false, mergeable = 'MERGEABLE' } = {},
) => {
  const checkout = await trainCheckout(repo, pulls);
  const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, name);
  const main = onMain
    ? checkout.main
    : pushCommit(checkout.cwd, checkout.main, 'refs/heads/main', 'later.txt');
  const moved = { ...checkout, main };
  const { output } = await startTrain(moved, {
    ...trainStore(moved, [
      ...pulls.map(number => feeder(checkout, number)),
      { number: FIX_PR, head: name, sha, mergeable },
    ]),
    'runs/9.json': trainRun(repo, 9, name, sha, run),
  });
  return { checkout, output, sha };
};

const passed = { status: 'completed', conclusion: 'success' };

/** Another fix train landed first, so main moved. Only a conflict with the new main is worth a rebuild (#2231, #2320, #2462). */
describe('Under merge = train, a fix train left behind main', () => {
  /**
   * Seen 2026-12-09: #2193 failed alone at 17:00:40 and main moved at 17:00:51. Testing it again on the newer main
   * would retry a failed run, so the fix train stays at the head that failed (#2231).
   */
  test('It leaves a failed fix train of one pull request at the head that failed', async () => {
    const { checkout, output, sha } = await fixTrain('split-40-b', [12], {
      status: 'completed',
      conclusion: 'failure',
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('split-40-b')).toBe(sha);
  });

  /** Rebuilding it would force-push its branch and cancel its run, throwing away every other fix train's run (#2320). */
  test('It leaves a fix train whose run is in progress as it is', async () => {
    const { checkout, output, sha } = await fixTrain('split-40-a', [12, 15], {
      status: 'in_progress',
      conclusion: null,
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('split-40-a')).toBe(sha);
  });

  /** A run that passed lands the fix train though main moved under it; rebuilding it would test it again for nothing (#2462). */
  test('It leaves a fix train whose run passed as it is', async () => {
    const { checkout, output, sha } = await fixTrain(
      'split-40-a',
      [12, 15],
      passed,
    );
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('split-40-a')).toBe(sha);
  });

  /** A fix train that conflicts with main can't land, so the train tick rebuilds it on main (#2050). */
  test('It rebuilds a green fix train that conflicts with main', async () => {
    const { checkout, output, sha } = await fixTrain(
      'split-40-a',
      [12, 15],
      passed,
      {
        mergeable: 'CONFLICTING',
      },
    );
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('split-40-a')).not.toBe(sha);
  });
});

/** Main hasn't moved since the fix train was built, so nothing calls for a rebuild (#2050). */
describe('Under merge = train, a fix train on the current main', () => {
  /** Rebuilding a green fix train already on main's head would throw away its passed run. */
  test('It leaves a green fix train as it is', async () => {
    const { checkout, output, sha } = await fixTrain(
      'split-40-a',
      [12, 15],
      passed,
      {
        onMain: true,
      },
    );
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('split-40-a')).toBe(sha);
  });
});

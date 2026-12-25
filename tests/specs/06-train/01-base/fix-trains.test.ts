/**
 * Fix trains behind main. Each fix train that lands moves main and leaves the others behind it. Main doesn't require
 * branches up to date, so tf leaves a fix train where it is: one still running keeps its run, one that passed lands as
 * it is, and one that failed alone names its culprit rather than being tested again (#2231, #2320, #2462). Read from
 * the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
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

// Fix train `name` of `pulls`, and main moved on under it unless `onMain`.
const built =
  (name: string, pulls: number[], onMain = false) =>
  async () => {
    const checkout = await trainCheckout(repo, pulls);
    const { cwd, heads } = checkout;
    const sha = pushTrain(cwd, checkout.main, heads, name);
    const main = onMain
      ? checkout.main
      : pushCommit(cwd, checkout.main, 'refs/heads/main', 'later.txt');
    return { checkout: { ...checkout, main }, name, sha };
  };

// Its head once tf has looked at it, open as pull request #41 with `run` on its head. `mergeable` is GitHub's word on
// #41 against main.
const headAfter = async (
  { checkout, name, sha }: Awaited<ReturnType<ReturnType<typeof built>>>,
  run: { status: string; conclusion: string | null },
  mergeable = 'MERGEABLE',
) => {
  const { output } = await startTrain(checkout, {
    ...trainStore(checkout, [
      ...[...checkout.heads.keys()].map(number => feeder(checkout, number)),
      { number: FIX_PR, head: name, sha, mergeable },
    ]),
    'runs/9.json': trainRun(repo, 9, name, sha, run),
  });
  if ((await trainTicks(output, 1)) === 0) {
    throw new Error('tf never looked at its trains');
  }
  return checkout.branch(name);
};

const passed = { status: 'completed', conclusion: 'success' };

/** Another fix train landed first, so main moved. Only a conflict with the new main is worth a rebuild (#2231, #2320, #2462). */
describe('Under merge = train, a fix train left behind main', () => {
  /** #12 alone. */
  describe('Of one pull request', () => {
    const ofOne = given(built('split-40-b', [12]));

    /**
     * Seen 2026-12-09: #2193 failed alone at 17:00:40 and main moved at 17:00:51. Testing it again on the newer main
     * would retry a failed run, so the fix train stays at the head that failed (#2231).
     */
    test('It leaves a failed fix train of one pull request at the head that failed', async () => {
      const failed = { status: 'completed', conclusion: 'failure' };
      expect(await headAfter(ofOne(), failed)).toBe(ofOne().sha);
    });
  });

  /** #12 and #15. */
  describe('Of two pull requests', () => {
    const ofTwo = given(built('split-40-a', [12, 15]));

    /** Rebuilding it would force-push its branch and cancel its run, throwing away every other fix train's run (#2320). */
    test('It leaves a fix train whose run is in progress as it is', async () => {
      const running = { status: 'in_progress', conclusion: null };
      expect(await headAfter(ofTwo(), running)).toBe(ofTwo().sha);
    });

    /** A run that passed lands the fix train though main moved under it; rebuilding it would test it again for nothing (#2462). */
    test('It leaves a fix train whose run passed as it is', async () => {
      expect(await headAfter(ofTwo(), passed)).toBe(ofTwo().sha);
    });

    /** A fix train that conflicts with main can't land, so the train tick rebuilds it on main (#2050). */
    test('It rebuilds a green fix train that conflicts with main', async () => {
      const head = await headAfter(ofTwo(), passed, 'CONFLICTING');
      expect(head).not.toBe(ofTwo().sha);
      expect(head).not.toBe('');
    });
  });
});

/** Main hasn't moved since the fix train was built, so nothing calls for a rebuild (#2050). */
describe('Under merge = train, a fix train on the current main', () => {
  const onMain = given(built('split-40-a', [12, 15], true));

  /** Rebuilding a green fix train already on main's head would throw away its passed run. */
  test('It leaves a green fix train as it is', async () => {
    expect(await headAfter(onMain(), passed)).toBe(onMain().sha);
  });
});

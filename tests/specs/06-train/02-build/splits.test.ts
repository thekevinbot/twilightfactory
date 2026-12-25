/**
 * A failed train splits. A train whose run failed with more than one pull request on it tells tf only that one of them
 * broke it, so tf splits its pull requests into two fix trains, each tested on its own, and splits a failed half again
 * until one pull request is left (#1805, #1856, #2580). Read from the sync's copy of GitHub (#3396).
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
  git,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { openedPulls, ridersOn } from '../../../utils/train-outcome.ts';
import { polled, timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const TRAIN_PR = 40;
const failed = { status: 'completed', conclusion: 'failure' };

// Train `name` of `pulls`, open as pull request #`number`. `moved` lands a commit on main after it.
const failing =
  (
    pulls: number[],
    { name = 'train', number = TRAIN_PR, moved = false } = {},
  ) =>
  async () => {
    const checkout = await trainCheckout(repo, pulls);
    const { cwd, heads } = checkout;
    const base = checkout.main;
    const sha = pushTrain(cwd, base, heads, name);
    const main = moved
      ? pushCommit(cwd, base, 'refs/heads/main', 'later.txt')
      : base;
    return { checkout: { ...checkout, main }, base, name, number, sha };
  };
type Failing = Awaited<ReturnType<ReturnType<typeof failing>>>;

// tf's loop on it, once its run has failed.
const looking = ({ checkout, name, number, sha }: Failing) =>
  startTrain(checkout, {
    ...trainStore(checkout, [
      ...[...checkout.heads.keys()].map(pull => feeder(checkout, pull)),
      { number, head: name, sha },
    ]),
    'runs/9.json': trainRun(repo, 9, name, sha, failed),
  });

// The same, once tf has pushed `halves`.
const split = async (train: Failing, halves: [string, string]) => {
  const loop = await looking(train);
  for (const half of halves) {
    if (!(await train.checkout.pushed(half))) {
      throw new Error(`tf never pushed ${half}`);
    }
  }
  return { ...train, ...loop };
};

/** Each test starts tf on a train or a half that has just failed, and reads the branches and pull requests it makes (#1805, #2580). */
describe('A failed train splits', () => {
  warmTrain(repo);

  /** #12 and #15 rode it, and main has moved since. */
  describe('Of two pull requests', () => {
    const two = given(failing([12, 15], { moved: true }));

    /** Each half gets its own branch, named after the failed train's pull request (#2580). */
    test('It splits a failed train of two pull requests into split-40-a and split-40-b, one each', async () => {
      const { checkout } = await split(two(), ['split-40-a', 'split-40-b']);
      expect(ridersOn(checkout, 'split-40-a')).toEqual([12]);
      expect(ridersOn(checkout, 'split-40-b')).toEqual([15]);
    });

    /**
     * A failed run is never retried (#1961), so main moving after a failed train doesn't rebuild it. The halves sit on the
     * failed train's own base, so each tests what the train tested, and `train` stays at the head that failed (#2273).
     */
    test("It builds a failed train's halves on its own base and leaves it at the head that failed, once main has moved", async () => {
      const { checkout, base, sha } = await split(two(), [
        'split-40-a',
        'split-40-b',
      ]);
      const { origin } = checkout;
      expect(checkout.branch('train')).toBe(sha);
      expect(git(origin, 'rev-parse', 'split-40-a^1')).toBe(base);
      expect(git(origin, 'rev-parse', 'split-40-b^1')).toBe(base);
    });
  });

  /** #12, #15, #18 and #21 rode it. */
  describe('Of four pull requests', () => {
    const four = given(failing([12, 15, 18, 21]));

    /** Halves split by order: the lower pull requests on one, the upper on the other. */
    test('It splits a failed train of four pull requests into its lower and upper halves', async () => {
      const { checkout } = await split(four(), ['split-40-a', 'split-40-b']);
      expect(ridersOn(checkout, 'split-40-a')).toEqual([12, 15]);
      expect(ridersOn(checkout, 'split-40-b')).toEqual([18, 21]);
    });

    /** Each half's pull request is titled as a half of the failed train and lists its members (#2580, #2721). */
    test("It opens each half's pull request titled as a half of #40, listing its members", async () => {
      const { github } = await split(four(), ['split-40-a', 'split-40-b']);
      // tf builds them side by side, so either may open first.
      await expect
        .poll(
          async () =>
            (await openedPulls(github))
              .toSorted((a, b) => a.title.localeCompare(b.title))
              .map(({ head, title, body }) => [
                head,
                title,
                body.match(/^- #\d+$/gm),
              ]),
          { timeout: timeLeft(), interval: 25 },
        )
        .toEqual([
          ['split-40-a', 'Split of #40, half a', ['- #12', '- #15']],
          ['split-40-b', 'Split of #40, half b', ['- #18', '- #21']],
        ]);
    });
  });

  /** split-40-a, open as pull request #41 with #12 and #15, is a half itself. Main has moved since. */
  describe('A half of an earlier train', () => {
    const half = given(
      failing([12, 15], { name: 'split-40-a', number: 41, moved: true }),
    );

    /** A failed half splits again, one fix train per pull request, named after the half. */
    test('It splits a failed fix train split-40-a of two pull requests into split-40-aa and split-40-ab', async () => {
      const { checkout } = await split(half(), ['split-40-aa', 'split-40-ab']);
      expect(ridersOn(checkout, 'split-40-aa')).toEqual([12]);
      expect(ridersOn(checkout, 'split-40-ab')).toEqual([15]);
    });

    /** A fix train's halves sit on the fix train's own base too, so each tests what it tested (#2273). */
    test("It builds a failed fix train's halves on its own base, once main has moved", async () => {
      const { checkout, base } = await split(half(), [
        'split-40-aa',
        'split-40-ab',
      ]);
      const { origin } = checkout;
      expect(git(origin, 'rev-parse', 'split-40-aa^1')).toBe(base);
      expect(git(origin, 'rev-parse', 'split-40-ab^1')).toBe(base);
    });
  });

  /** Only #12 rode it, so the failure is its own. */
  describe('Of one pull request', () => {
    const one = given(failing([12]));

    /** A failed train's lone pull request is held at the head that failed on `culprit-<N>`, with no pull request (#1961). */
    test('It holds a failed train of one pull request #12 on culprit-12 and opens no pull request', async () => {
      const { checkout } = one();
      const { github } = await looking(one());
      expect(await checkout.pushed('culprit-12')).toBe(one().sha);
      expect(
        (await github.writes()).filter(
          write => write.startsWith('POST') && write.endsWith('/pulls'),
        ),
      ).toEqual([]);
    });
  });

  /** #12 and #15 rode train-5, and #12's agent has pushed since. */
  describe('With a rider that pushed', () => {
    const pushed = given(async () => {
      const train = await failing([12, 15], { name: 'train-5', number: 41 })();
      const { cwd, heads } = train.checkout;
      const more = ['refs/heads/issue-12', 'more-12.txt'] as const;
      heads.set(12, pushCommit(cwd, heads.get(12) ?? '', ...more));
      return train;
    });

    /**
     * A rider that pushed after its train failed is on no train, so the failure says nothing about its new head. The rider
     * left rides a fix train of its own, without the pushed head (#1805, #3135).
     */
    test('It splits the rider left onto split-41-a, once the other rider of failed train-5 pushed', async () => {
      const { checkout, sha } = pushed();
      await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: 41, head: 'train-5', sha },
        ]),
        'runs/9.json': trainRun(repo, 9, 'train-5', sha, failed),
      });
      expect(await checkout.pushed('split-41-a')).not.toBe('');
      expect(ridersOn(checkout, 'split-41-a')).toEqual([15]);
    });
  });
});

/** Train #40 failed with #12 and #15, which ride split-40-a and split-40-b. It was rebuilt with #18 and #21 and failed again (#2722). */
describe('A train that fails a second time', () => {
  warmTrain(repo);
  const failedTwice = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15, 18, 21]);
    const { cwd, main, heads } = checkout;
    const only = (...pulls: number[]) =>
      new Map(pulls.map(pull => [pull, heads.get(pull) ?? '']));
    const halfA = pushTrain(cwd, main, only(12), 'split-40-a');
    const halfB = pushTrain(cwd, main, only(15), 'split-40-b');
    const sha = pushTrain(cwd, main, only(18, 21));
    return { checkout, sha, halfA, halfB };
  });

  /** The second split starts halves of its own and leaves the first split's halves and members alone (#2722). */
  test('It splits the second failure of train #40 onto new branches and keeps split-40-a and split-40-b as they were', async () => {
    const { checkout, sha, halfA, halfB } = failedTwice();
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [
        ...[12, 15, 18, 21].map(pull => feeder(checkout, pull)),
        { number: TRAIN_PR, head: 'train', sha },
        { number: 41, head: 'split-40-a', sha: halfA },
        { number: 42, head: 'split-40-b', sha: halfB },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', sha, failed),
    });
    const opened = await polled(
      () => openedPulls(github),
      pulls => pulls.length > 1,
    );
    // tf builds them side by side, so either may open first.
    const halves = opened.map(({ head }) => head).toSorted();
    expect(halves.map(head => ridersOn(checkout, head))).toEqual([[18], [21]]);
    expect([
      checkout.branch('split-40-a'),
      checkout.branch('split-40-b'),
    ]).toEqual([halfA, halfB]);
  });
});

/** GitHub refuses a half's pull request because one already exists that the sync hasn't copied yet (#2389). */
describe('A half whose pull request already exists', () => {
  // Nothing changes after the refusal, so its next look is one of its own.
  warmTrain(repo, { refreshMs: 100 });
  const refused = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, 'train');
    const { output } = await startTrain(
      checkout,
      {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: TRAIN_PR, head: 'train', sha },
        ]),
        'runs/9.json': trainRun(repo, 9, 'train', sha, failed),
      },
      {
        answer: github =>
          github.refusePulls(
            'A pull request already exists for acme:split-40-a.',
          ),
      },
    );
    if (!(await checkout.pushed('split-40-a'))) {
      throw new Error('tf never pushed split-40-a');
    }
    return { checkout, output };
  });

  /** The half's branch stays, so that pull request isn't closed under it; only another refusal deletes it (#2389). */
  test("It keeps the half's branch", async () => {
    const { checkout, output } = refused();
    const next = (await trainTicks(output, 0, 0)) + 1;
    expect(await trainTicks(output, next)).toBeGreaterThanOrEqual(next);
    expect(checkout.branch('split-40-a')).not.toBe('');
    expect(output()).not.toContain('a fix train has no pull request');
  });
});

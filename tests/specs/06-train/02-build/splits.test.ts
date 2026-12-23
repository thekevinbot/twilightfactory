/**
 * A failed train splits. A train whose run failed with more than one pull request on it tells tf only that one of them
 * broke it, so tf splits its pull requests into two fix trains, each tested on its own, and splits a failed half again
 * until one pull request is left (#1805, #1856, #2580). Read from the sync's copy of GitHub (#3396).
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
  git,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo, { refreshMs: 100 });
const TRAIN_PR = 40;
const failed = { status: 'completed', conclusion: 'failure' };

// Whether origin's `branch` holds `sha`.
const holds = (origin: string, branch: string, sha: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
};

// Train `name` of `pulls`, open as pull request #`number`, whose run failed, once tf has pushed `halves`. `moved` lands
// a commit on main after it.
const failedTrain = async (
  pulls: number[],
  halves: [string, string],
  { name = 'train', number = TRAIN_PR, moved = false } = {},
) => {
  const checkout = await trainCheckout(repo, pulls);
  const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, name);
  const main = moved
    ? pushCommit(checkout.cwd, checkout.main, 'refs/heads/main', 'later.txt')
    : checkout.main;
  const now = { ...checkout, main };
  const { github, output } = await startTrain(now, {
    ...trainStore(now, [
      ...pulls.map(pull => feeder(checkout, pull)),
      { number, head: name, sha },
    ]),
    'runs/9.json': trainRun(repo, 9, name, sha, failed),
  });
  for (const half of halves) {
    if (!(await checkout.pushed(half, 800))) {
      throw new Error(`tf never pushed ${half}`);
    }
  }
  return { checkout, sha, github, output };
};

describe('A failed train splits', () => {
  /** Each half gets its own branch, named after the failed train's pull request (#2580). */
  test('It splits a failed train of two pull requests into split-40-a and split-40-b, one each', async () => {
    const { checkout } = await failedTrain(
      [12, 15],
      ['split-40-a', 'split-40-b'],
    );
    const { origin, heads } = checkout;
    expect(holds(origin, 'split-40-a', heads.get(12) ?? '')).toBe(true);
    expect(holds(origin, 'split-40-a', heads.get(15) ?? '')).toBe(false);
    expect(holds(origin, 'split-40-b', heads.get(15) ?? '')).toBe(true);
    expect(holds(origin, 'split-40-b', heads.get(12) ?? '')).toBe(false);
  });

  /** Halves split by order: the lower pull requests on one, the upper on the other. */
  test('It splits a failed train of four pull requests into its lower and upper halves', async () => {
    const { checkout } = await failedTrain(
      [12, 15, 18, 21],
      ['split-40-a', 'split-40-b'],
    );
    const { origin, heads } = checkout;
    const on = (branch: string) =>
      [12, 15, 18, 21].filter(pull =>
        holds(origin, branch, heads.get(pull) ?? ''),
      );
    expect(on('split-40-a')).toEqual([12, 15]);
    expect(on('split-40-b')).toEqual([18, 21]);
  });

  /** Each half's pull request is titled as a half of the failed train and lists its members (#2580, #2721). */
  test("It opens each half's pull request titled as a half of #40, listing its members", async () => {
    const { github } = await failedTrain(
      [12, 15, 18, 21],
      ['split-40-a', 'split-40-b'],
    );
    const opened = async () =>
      (await github.requests())
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' && absoluteUrl.endsWith('/pulls'),
        )
        .map(({ body }) => JSON.parse(body) as Record<string, string>);
    await expect
      .poll(
        async () =>
          (await opened()).map(({ head, title, body }) => [
            head,
            title,
            body?.match(/^- #\d+$/gm),
          ]),
        { timeout: 400, interval: 25 },
      )
      .toEqual([
        ['split-40-a', 'Split of #40, half a', ['- #12', '- #15']],
        ['split-40-b', 'Split of #40, half b', ['- #18', '- #21']],
      ]);
  });

  /** A failed half splits again, one fix train per pull request, named after the half. */
  test('It splits a failed fix train split-40-a of two pull requests into split-40-aa and split-40-ab', async () => {
    const { checkout } = await failedTrain(
      [12, 15],
      ['split-40-aa', 'split-40-ab'],
      {
        name: 'split-40-a',
        number: 41,
      },
    );
    const { origin, heads } = checkout;
    expect(holds(origin, 'split-40-aa', heads.get(12) ?? '')).toBe(true);
    expect(holds(origin, 'split-40-aa', heads.get(15) ?? '')).toBe(false);
    expect(holds(origin, 'split-40-ab', heads.get(15) ?? '')).toBe(true);
    expect(holds(origin, 'split-40-ab', heads.get(12) ?? '')).toBe(false);
  });

  /**
   * A failed run is never retried (#1961), so main moving after a failed train doesn't rebuild it. The halves sit on the
   * failed train's own base, so each tests what the train tested, and `train` stays at the head that failed (#2273).
   */
  test("It builds a failed train's halves on its own base and leaves it at the head that failed, once main has moved", async () => {
    const { checkout, sha } = await failedTrain(
      [12, 15],
      ['split-40-a', 'split-40-b'],
      {
        moved: true,
      },
    );
    const { origin, main } = checkout;
    expect(checkout.branch('train')).toBe(sha);
    expect(git(origin, 'rev-parse', 'split-40-a^1')).toBe(main);
    expect(git(origin, 'rev-parse', 'split-40-b^1')).toBe(main);
  });

  /**
   * With main moved, a half without main in it looks like a held culprit main has moved past, and tf deletes those. The
   * sync takes a while to read a pull request tf just opened, so tf must know of its own at once and keep both halves
   * (#2273, #3396).
   */
  test('It keeps both halves on its next tick, before the sync has read their pull requests, once main has moved', async () => {
    const { checkout, github, output } = await failedTrain(
      [12, 15],
      ['split-40-a', 'split-40-b'],
      { moved: true },
    );
    const opened = async () =>
      (await github.writes()).filter(
        write => write.startsWith('POST') && write.endsWith('/pulls'),
      );
    await expect.poll(opened, { timeout: 400, interval: 20 }).toHaveLength(2);
    await trainTicks(output, (await trainTicks(output, 0, 0)) + 2, 300);
    expect(await opened()).toHaveLength(2);
    expect(checkout.branch('split-40-a')).not.toBe('');
    expect(checkout.branch('split-40-b')).not.toBe('');
  });

  /** A fix train's halves sit on the fix train's own base too, so each tests what it tested (#2273). */
  test("It builds a failed fix train's halves on its own base, once main has moved", async () => {
    const { checkout } = await failedTrain(
      [12, 15],
      ['split-40-aa', 'split-40-ab'],
      { name: 'split-40-a', number: 41, moved: true },
    );
    const { origin, main } = checkout;
    expect(git(origin, 'rev-parse', 'split-40-aa^1')).toBe(main);
    expect(git(origin, 'rev-parse', 'split-40-ab^1')).toBe(main);
  });

  /** A failed train's lone pull request is held at the head that failed on `culprit-<N>`, with no pull request (#1961). */
  test('It holds a failed train of one pull request #12 on culprit-12 and opens no pull request', async () => {
    const now = await trainCheckout(repo, [12]);
    const sha = pushTrain(now.cwd, now.main, now.heads);
    const { github } = await startTrain(now, {
      ...trainStore(now, [
        feeder(now, 12),
        { number: TRAIN_PR, head: 'train', sha },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', sha, failed),
    });
    expect(await now.pushed('culprit-12', 800)).toBe(sha);
    expect(
      (await github.writes()).filter(
        write => write.startsWith('POST') && write.endsWith('/pulls'),
      ),
    ).toEqual([]);
  });

  /**
   * A rider that pushed after its train failed is on no train, so the failure says nothing about its new head. The rider
   * left rides a fix train of its own, without the pushed head (#1805, #3135).
   */
  test('It splits the rider left onto split-41-a, once the other rider of failed train-5 pushed', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(
      checkout.cwd,
      checkout.main,
      checkout.heads,
      'train-5',
    );
    const moved = pushCommit(
      checkout.cwd,
      checkout.heads.get(12) ?? '',
      'refs/heads/issue-12',
      'more-12.txt',
    );
    await startTrain(checkout, {
      ...trainStore(checkout, [
        { ...feeder(checkout, 12), sha: moved },
        feeder(checkout, 15),
        { number: 41, head: 'train-5', sha },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train-5', sha, failed),
    });
    expect(await checkout.pushed('split-41-a', 800)).not.toBe('');
    expect(
      holds(checkout.origin, 'split-41-a', checkout.heads.get(15) ?? ''),
    ).toBe(true);
    expect(holds(checkout.origin, 'split-41-a', moved)).toBe(false);
  });

  /**
   * Train #40 failed with #12 and #15, which ride split-40-a and split-40-b. It was rebuilt with #18 and #21 and failed
   * again. The second split starts halves of its own and leaves the first split's halves and members alone (#2722).
   */
  test('It splits a second failure of train #40 onto new branches and keeps split-40-a and split-40-b as they were', async () => {
    const checkout = await trainCheckout(repo, [12, 15, 18, 21]);
    const { cwd, main, heads } = checkout;
    const only = (...pulls: number[]) =>
      new Map(pulls.map(pull => [pull, heads.get(pull) ?? '']));
    const halfA = pushTrain(cwd, main, only(12), 'split-40-a');
    const halfB = pushTrain(cwd, main, only(15), 'split-40-b');
    const sha = pushTrain(cwd, main, only(18, 21));
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [
        ...[12, 15, 18, 21].map(pull => feeder(checkout, pull)),
        { number: TRAIN_PR, head: 'train', sha },
        { number: 41, head: 'split-40-a', sha: halfA },
        { number: 42, head: 'split-40-b', sha: halfB },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', sha, failed),
    });
    const opened = async () =>
      (await github.requests())
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' && absoluteUrl.endsWith('/pulls'),
        )
        .map(({ body }) => String(JSON.parse(body).head));
    await expect.poll(opened, { timeout: 800, interval: 25 }).toHaveLength(2);
    const second = await opened();
    expect(
      second.map(head => [
        holds(checkout.origin, head, heads.get(18) ?? ''),
        holds(checkout.origin, head, heads.get(21) ?? ''),
      ]),
    ).toEqual([
      [true, false],
      [false, true],
    ]);
    expect([
      checkout.branch('split-40-a'),
      checkout.branch('split-40-b'),
    ]).toEqual([halfA, halfB]);
  });

  /**
   * GitHub refuses a half's pull request because one already exists that the sync hasn't copied yet. The half's branch
   * stays, so that pull request isn't closed under it; only another refusal deletes it (#2389).
   */
  test("It keeps a half's branch when GitHub says its pull request already exists", async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, 'train');
    const loop = await startTrain(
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
    expect(await checkout.pushed('split-40-a', 800)).not.toBe('');
    const next = (await trainTicks(loop.output, 0, 0)) + 1;
    const ticks = await trainTicks(loop.output, next, 400);
    expect(ticks).toBeGreaterThanOrEqual(next);
    expect(checkout.branch('split-40-a')).not.toBe('');
    expect(loop.output()).not.toContain('a fix train has no pull request');
  });
});

/**
 * Pull requests waiting over 30 minutes behind a train in flight start a train of their own (#2217, #2618), named
 * `train-2` (#2580), built on main, and listing only what it carries (#2721). The train in flight and its run are left
 * alone (#2379). Read from the sync's copy of GitHub (#3396), against a bare origin on disk.
 */
import { describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  git,
  pullAt,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const WAIT_MS = 800;

const contains = (origin: string, sha: string, ref: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, ref);
    return true;
  } catch {
    return false;
  }
};

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// tf's loop with `checkout`'s pull requests open and #12 on `train`, whose run is in progress. Resolves once tf opened
// train-2's pull request, with its head and title and body, or with none after the wait.
const behindTrain = async (checkout: Checkout) => {
  const { cwd, main, heads } = checkout;
  const train = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
  const { github } = await startTrain(checkout, {
    ...trainStore(checkout, [
      ...[...heads.keys()].map(number => feeder(checkout, number)),
      { number: 40, head: 'train', sha: train },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', train, {
      status: 'in_progress',
      conclusion: null,
    }),
  });
  const opened = async () =>
    (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/pulls`),
      )
      .map(({ body }) => JSON.parse(body));
  await until(async () => (await opened()).length > 0, WAIT_MS);
  const carries = (pull: number) =>
    contains(checkout.origin, heads.get(pull) ?? '', 'refs/heads/train-2');
  return { train, opened: await opened(), carries };
};

const hourAgo = () => new Date(Date.now() - 60 * 60_000);

/** The next train, for pull requests that waited over 30 minutes behind the one in flight. */
describe('Pull requests waiting behind a train in flight', () => {
  /**
   * A second regular train, started for the pull requests waiting over 30 minutes, is `train-2`: the lowest free number.
   * Nothing failed, so nothing in its name says "fix" (#2580).
   */
  test('start train-2, titled "Train 2", carrying them all', async () => {
    const checkout = await trainCheckout(repo, [12, 13, 14, 15], {
      committed: hourAgo(),
    });
    const { train, opened, carries } = await behindTrain(checkout);
    expect(opened.map(({ head, title }) => [head, title])).toEqual([
      ['train-2', 'Train 2'],
    ]);
    expect(checkout.otherTrains()).toEqual(['train-2']);
    expect([13, 14, 15].map(carries)).toEqual([true, true, true]);
    expect(checkout.branch('train')).toBe(train);
  });

  /**
   * #13 and #14 conflict with each other, so train-2 takes #13 alone. Its pull request lists what it carries, so nobody
   * reads #14 as aboard (#2721).
   */
  test("leave one train-2 couldn't merge out of its pull request's body", async () => {
    const checkout = await trainCheckout(repo, [12, 13, 14], {
      clash: [13, 14],
      committed: hourAgo(),
    });
    const { opened, carries } = await behindTrain(checkout);
    expect([carries(13), carries(14)]).toEqual([true, false]);
    expect(opened[0]?.body).toContain('#13');
    expect(opened[0]?.body).not.toContain('#14');
  });

  /**
   * Once the oldest of five has waited over 30 minutes, one train starts that carries all five, built on main with its
   * own pull request into main, while `train` and its run are untouched (#2379, #2217, #2618).
   */
  test('start one train-2 on main for five, once the oldest has waited over 30 minutes', async () => {
    const checkout = await trainCheckout(repo, [12]);
    for (const [pull, ago] of [
      [15, 35],
      [17, 33],
      [19, 31],
      [21, 28],
      [23, 26],
    ] as const) {
      checkout.heads.set(
        pull,
        await pullAt(checkout.cwd, checkout.main, pull, ago),
      );
    }
    const { train, opened, carries } = await behindTrain(checkout);
    expect([15, 17, 19, 21, 23, 12].map(carries)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(contains(checkout.origin, checkout.main, 'refs/heads/train-2')).toBe(
      true,
    );
    expect(opened).toContainEqual(
      expect.objectContaining({ head: 'train-2', base: 'main' }),
    );
    expect(checkout.otherTrains()).toEqual(['train-2']);
    expect(checkout.branch('train')).toBe(train);
  });

  /** One pull request that waited over 30 minutes starts a train on its own, not held back by a long train run (#2379, #2217). */
  test('start train-2 for one pull request waiting over 30 minutes', async () => {
    const checkout = await trainCheckout(repo, [12]);
    checkout.heads.set(15, await pullAt(checkout.cwd, checkout.main, 15, 60));
    const { train, opened, carries } = await behindTrain(checkout);
    expect([carries(15), carries(12)]).toEqual([true, false]);
    expect(contains(checkout.origin, checkout.main, 'refs/heads/train-2')).toBe(
      true,
    );
    expect(opened).toContainEqual(
      expect.objectContaining({ head: 'train-2', base: 'main' }),
    );
    expect(checkout.branch('train')).toBe(train);
  });
});

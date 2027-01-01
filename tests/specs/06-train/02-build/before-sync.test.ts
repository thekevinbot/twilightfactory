/**
 * tf pushes a train and only later reads it back from GitHub, with its next sync. Anything that makes it look at its
 * trains in between must find the train it just pushed: building it again pushes a new head, and GitHub starts its tests
 * over (#3396). Each test writes a run of main's tests as the sync would, and nothing about the train.
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { mainRun } from '../../../utils/store.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import {
  looksAgain,
  openedPulls,
  rebuilt,
} from '../../../utils/train-outcome.ts';

const repo = 'acme/widgets';
// How often tf changed pull request `number`: it names a train's riders there each time it builds it, or closes it.
const changes = async (
  { requests }: Awaited<ReturnType<typeof startTrain>>['github'],
  number: number,
) =>
  (await requests()).filter(
    ({ method, absoluteUrl }) =>
      method === 'PATCH' && absoluteUrl.endsWith(`/pulls/${number}`),
  ).length;
const failed = { status: 'completed', conclusion: 'failure' };
const cancelled = { status: 'completed', conclusion: 'cancelled' };

/** The sync has read none of what tf did to the train. */
describe('A look at the trains before the sync has read the last push', () => {
  warmTrain(repo);

  /** #12 and #15 wait, with no train out. */
  describe('A new train', () => {
    const built = given(async () => {
      const checkout = await trainCheckout(repo, [12, 15]);
      const loop = await startTrain(
        checkout,
        trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
      );
      await checkout.pushed('train');
      return { checkout, ...loop };
    });

    /** One train and one pull request for it, however often tf looks (#3396). */
    test('It neither builds nor opens the train again', async () => {
      const { checkout, github, output } = built();
      const { cwd, main } = checkout;
      const passed = { 'runs/77.json': mainRun(77, main) };
      expect(await looksAgain(cwd, output, passed)).toBe(true);
      expect(await openedPulls(github)).toHaveLength(1);
    });
  });

  /** Train #40 failed with #12, which has closed since. #15 waits. */
  describe('A failed train whose riders left', () => {
    const replaced = given(async () => {
      const checkout = await trainCheckout(repo, [12, 15]);
      const { cwd, main, heads } = checkout;
      const twelve = new Map([[12, heads.get(12) ?? '']]);
      const sha = pushTrain(cwd, main, twelve);
      const loop = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 15),
          { number: 40, head: 'train', sha },
        ]),
        'runs/9.json': trainRun(repo, 9, 'train', sha, failed),
      });
      await rebuilt(checkout, 'train', sha);
      return { checkout, ...loop };
    });

    /** The next batch rides a pull request of its own (#3510). The failure of the train before it says nothing about #15 (#3396). */
    test('It is replaced once, and its failure is not held against the next rider', async () => {
      const { checkout, github, output } = replaced();
      const { cwd, main } = checkout;
      const passed = { 'runs/77.json': mainRun(77, main) };
      expect(await looksAgain(cwd, output, passed)).toBe(true);
      expect(await openedPulls(github)).toHaveLength(1);
      expect(await changes(github, 40)).toBe(1);
      expect(checkout.branch('culprit-15')).toBe('');
    });
  });

  /** A cancelled run makes tf build the same batch again on the same branch and pull request (#2232). */
  describe.each([
    { kind: 'A rebuilt train', name: 'train', number: 40 },
    { kind: 'A rebuilt fix train', name: 'split-40-a', number: 41 },
  ])('$kind', ({ name, number }) => {
    const again = given(async () => {
      const checkout = await trainCheckout(repo, [12, 15]);
      const { cwd, main, heads } = checkout;
      const sha = pushTrain(cwd, main, heads, name);
      const loop = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number, head: name, sha },
        ]),
        'runs/9.json': trainRun(repo, 9, name, sha, cancelled),
      });
      await rebuilt(checkout, name, sha);
      return { checkout, ...loop };
    });

    /** The cancelled run belongs to the head tf has replaced, so it says nothing about the new one (#3396). */
    test('It is not built again for the run of its old head', async () => {
      const { checkout, github, output } = again();
      const { cwd, main } = checkout;
      const passed = { 'runs/77.json': mainRun(77, main) };
      expect(await looksAgain(cwd, output, passed)).toBe(true);
      expect(await changes(github, number)).toBe(1);
    });
  });
});

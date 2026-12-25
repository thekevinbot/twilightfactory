/**
 * Trains when something breaks (#2379): the origin refusing the push of `train`, and a train branch or pull request
 * removed by hand. tf stores nothing, so it starts over from main. Read from the sync's copy of GitHub (#3396).
 */
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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
import { openedPulls, rebuilt } from '../../../utils/train-outcome.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

// Train's merges since `main`: the heads merged in.
const ridersOf = (origin: string, main: string, train: string) =>
  git(origin, 'log', '--first-parent', '--format=%P', `${main}..${train}`)
    .split('\n')
    .map(parents => parents.split(' ')[1])
    .toSorted();

const openedTrain = async (
  github: Awaited<ReturnType<typeof startTrain>>['github'],
) => (await openedPulls(github)).some(({ head }) => head === 'train');

/** The origin can refuse the push of `train`, as a server-side rule does. */
describe('A refused push of train', () => {
  const locked = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    writeFileSync(
      path.join(checkout.origin, 'hooks', 'update'),
      '#!/bin/sh\nif [ "$1" = refs/heads/train ]; then echo "train is locked" >&2; exit 1; fi\n',
      { mode: 0o755 },
    );
    return checkout;
  });

  /** A train pull request would test nothing tf built, so tf opens none and says why. */
  test('It opens no pull request and shows git’s refusal', async () => {
    const checkout = locked();
    const loop = await startTrain(
      checkout,
      trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    );
    const said = () => `${loop.output()}${loop.errors()}`;
    await until(() => /train is locked/.test(said()));
    expect(said()).toMatch(/train is locked/);
    expect(checkout.branch('train')).toBe('');
    expect(await openedTrain(loop.github)).toBe(false);
  });
});

/** A train branch or train pull request removed by hand: tf starts over from main, as nothing is stored. */
describe('A train removed by hand', () => {
  // `train` with #12 and #15 on it, at its old main.
  const removed = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    return { checkout, train: pushTrain(cwd, main, heads) };
  });

  /** Deleting `train` mid-run closes its pull request. Its heads are still open, so tf builds a new train from main. */
  test('With train deleted and its pull request closed mid-run, it builds a new train from main and opens a new pull request', async () => {
    const { checkout, train } = removed();
    const { cwd, origin, main, heads } = checkout;
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: 40, head: 'train', sha: train },
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    await trainTicks(loop.output, 1);
    expect(await openedTrain(loop.github)).toBe(false);
    git(origin, 'update-ref', '-d', 'refs/heads/train');
    rmSync(path.join(cwd, '.twilightfactory', 'pull-requests', '40.json'));
    const again = await checkout.pushed('train');
    expect(ridersOf(origin, main, again)).toEqual(
      [...heads.values()].toSorted(),
    );
    expect(await until(() => openedTrain(loop.github))).toBe(true);
  });

  /** Closing the train pull request by hand leaves `train` behind on an older main. tf doesn't take it as a train. */
  test('With the train pull request closed and train left behind, it builds a new train on the current main and opens a pull request', async () => {
    const { checkout, train: stale } = removed();
    const { cwd, origin, heads } = checkout;
    const current = pushCommit(
      cwd,
      checkout.main,
      'refs/heads/main',
      'main.txt',
    );
    const moved = { ...checkout, main: current };
    const loop = await startTrain(
      moved,
      trainStore(moved, [feeder(moved, 12), feeder(moved, 15)]),
    );
    await rebuilt(checkout, 'train', stale);
    expect(ridersOf(origin, current, checkout.branch('train'))).toEqual(
      [...heads.values()].toSorted(),
    );
    expect(await until(() => openedTrain(loop.github))).toBe(true);
  });
});

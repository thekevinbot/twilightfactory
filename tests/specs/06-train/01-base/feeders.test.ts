/** The train machine builds from the pull requests, merge states and train runs in the sync's copy of GitHub, never from tf's own reads (#3386, #3396). */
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
const TRAIN_PR = 40;

/** No train is up yet, so whether tf builds one rests on what the store says of each open pull request (#2379). */
describe('A pull request waiting for a train', () => {
  /** The store says pull request 12 merges cleanly, so tf builds a train with it and pushes it to origin. */
  test('It builds a train from a pull request only the store lists', async () => {
    const checkout = await trainCheckout(repo, [12]);
    await startTrain(checkout, trainStore(checkout, [feeder(checkout, 12)]));
    const deadline = Date.now() + 900;
    while (checkout.branch('train') === '' && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    expect(checkout.branch('train')).not.toBe('');
  });

  /** The store says pull request 12 conflicts with main, so its agent resolves it first and no train is built (#1799, #2379). */
  test('It builds and opens no train when no pull request can ride one', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { output, pullWrites } = await startTrain(
      checkout,
      trainStore(checkout, [feeder(checkout, 12, 'CONFLICTING')]),
    );
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe('');
    expect(await pullWrites()).toEqual([]);
  });
});

/** It can't ride the train as built, and building again would leave it out again (#2053). */
describe('A feeder that conflicts with another feeder', () => {
  /**
   * A failed train with no riders whose body lists its one feeder as left out is left alone: tf reads the body from
   * the store, sees nothing new, and neither moves `train` nor rewrites the body (#2053, #2379).
   */
  test('It does not rebuild a failed train for a feeder its last build left out', async () => {
    const checkout = await trainCheckout(repo, [15], { clash: [15] });
    const main = pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'clash.txt',
    );
    const moved = { ...checkout, main };
    const train = pushTrain(checkout.cwd, main, new Map());
    const left = feeder(checkout, 15);
    const body = `Left out, as they don't merge cleanly:\n- #15 at ${left.sha}`;
    const { output, pullWrites } = await startTrain(moved, {
      ...trainStore(moved, [
        left,
        { number: TRAIN_PR, head: 'train', sha: train, body },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        conclusion: 'failure',
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });
});

/** The train is testing the rider's old head when its new one arrives (#1799). */
describe('A feeder pushed mid-train', () => {
  /** A rider's new head waits for the next train: `train` stays where it is while its run is in progress (#1799, #2379). */
  test('It leaves the train alone while its run is in progress when a rider pushes', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const train = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const pushed = pushCommit(
      checkout.cwd,
      checkout.heads.get(15) ?? '',
      'refs/pull/15/head',
      'pr-15.txt',
    );
    const { output, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { number: 15, head: 'issue-15', sha: pushed },
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    expect(await trainTicks(output, 1, 900)).toBeGreaterThan(0);
    expect(checkout.branch('train')).toBe(train);
    expect(await pullWrites()).toEqual([]);
  });
});

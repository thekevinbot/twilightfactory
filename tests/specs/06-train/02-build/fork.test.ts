/**
 * Forking a train: `tf fork <N>` starts a fix train that holds only pull request N, built on main and tested on its
 * own, and takes N off the regular train. It exists so a pull request stuck on a train that keeps failing whole, as
 * #2291 was on #2390, can land by itself (#2447). Read from the sync's copy of GitHub (#3396).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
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
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { openedPulls, ridersOn } from '../../../utils/train-outcome.ts';

const repo = 'acme/widgets';
warmTrain(repo);

/** Forking one pull request off a regular train in flight (#2447). */
describe('Forking a pull request off a train in flight', () => {
  // tf has looked at the train, #12 and #15 on it, whose run is in progress.
  const inFlight = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, 'train');
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: 40, head: 'train', sha },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', sha, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    await trainTicks(loop.output, 1);
    return { checkout, loop };
  });

  /**
   * The forked pull request leaves the regular train: it is rebuilt on main without it and keeps its other riders, so a
   * failure of either train no longer holds back the other. The fork gets a branch of its own, and a pull request into main
   * whose title names #15, so the list of trains says what it is (#2447).
   */
  test('`tf fork 15` takes #15 off the regular train, keeps #12 on it, and builds fork-15', async () => {
    const { checkout, loop } = inFlight();
    await promisify(execFile)('tf', ['fork', '15'], {
      cwd: checkout.cwd,
      env: { ...process.env, ...loop.env },
    });
    expect(ridersOn(checkout, 'train')).toEqual([12]);
    expect(ridersOn(checkout, 'fork-15')).toEqual([15]);
    expect(await openedPulls(loop.github)).toContainEqual(
      expect.objectContaining({
        head: 'fork-15',
        base: 'main',
        title: 'Fork of #15',
      }),
    );
  });
});

/** #15 rides a fork of its own, #41, which GitHub allows one pull request for. */
describe('Forking a pull request that is on a fork already', () => {
  const forked = given(async () => {
    const checkout = await trainCheckout(repo, [15]);
    const { cwd, main, heads } = checkout;
    const sha = pushTrain(cwd, main, heads, 'fork-15');
    const loop = await startTrain(
      checkout,
      trainStore(checkout, [
        feeder(checkout, 15),
        { number: 41, head: 'fork-15', sha },
      ]),
      {
        answer: github =>
          github.refusePulls('A pull request already exists for acme:fork-15.'),
      },
    );
    await trainTicks(loop.output, 1);
    return { checkout, loop };
  });

  /** Asked twice, by hand or by a script, it keeps the fork's branch and pull request rather than fail (#2233, #2447). */
  test('`tf fork 15` starts it over on the same branch and pull request', async () => {
    const { checkout, loop } = forked();
    await promisify(execFile)('tf', ['fork', '15'], {
      cwd: checkout.cwd,
      env: { ...process.env, ...loop.env },
    });
    expect(ridersOn(checkout, 'fork-15')).toEqual([15]);
    expect((await loop.pullWrites()).at(-1)).toMatch(/^PATCH .*\/pulls\/41$/);
  });
});

/**
 * Forking a train: `tf fork <N>` starts a fix train that holds only pull request N, built on main and tested on its
 * own, and takes N off the regular train. It exists so a pull request stuck on a train that keeps failing whole, as
 * #2291 was on #2390, can land by itself (#2447). Read from the sync's copy of GitHub (#3396).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

// Whether origin's `branch` holds `sha`.
const holds = (origin: string, branch: string, sha: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
};

/** Forking one pull request off a regular train in flight (#2447). */
describe('Forking a pull request off a train in flight', () => {
  /**
   * The forked pull request leaves the regular train: it is rebuilt on main without it and keeps its other riders, so a
   * failure of either train no longer holds back the other. The fork gets a branch of its own, and a pull request into main
   * whose title names #15, so the list of trains says what it is (#2447).
   */
  test('`tf fork 15` takes #15 off the regular train, keeps #12 on it, and builds fork-15', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, origin, heads } = checkout;
    const sha = pushTrain(cwd, checkout.main, heads, 'train');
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
    await trainTicks(loop.output, 1, 600);
    await promisify(execFile)('tf', ['fork', '15'], {
      cwd,
      env: { ...process.env, ...loop.env },
    });
    expect(holds(origin, 'train', heads.get(15) ?? '')).toBe(false);
    expect(holds(origin, 'train', heads.get(12) ?? '')).toBe(true);
    expect(holds(origin, 'fork-15', heads.get(15) ?? '')).toBe(true);
    const opened = (await loop.github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith('/pulls'),
      )
      .map(({ body }) => JSON.parse(body));
    expect(opened).toContainEqual(
      expect.objectContaining({
        head: 'fork-15',
        base: 'main',
        title: 'Fork of #15',
      }),
    );
  });
});

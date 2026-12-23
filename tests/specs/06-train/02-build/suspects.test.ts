/**
 * A pull request on a failed train has no verdict until a fix train tests it, so it stays off the regular train
 * (#1804, #2234). That holds for one its split left out for conflicting with another member, though it merges onto main
 * alone (#2731). Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const running = { status: 'in_progress', conclusion: null };

// Whether origin's `branch` holds `sha`.
const holds = (origin: string, branch: string, sha: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
};

/** Suspects of a failed train and the regular train (#2731). */
describe('A suspect of a failed train', () => {
  /**
   * Train #40 failed with #12, #13 and #14. Its half split-40-a was asked for #12 and #13, but both write one file, so it
   * merged only #13. #15 was never on a train and rides, so the regular train gets built, without #12.
   */
  test('It stays off the regular train when its split left it out for conflicting with another member', async () => {
    const checkout = await trainCheckout(repo, [12, 13, 14, 15], {
      clash: [12, 13],
    });
    const { cwd, main, heads, origin } = checkout;
    const only = (pull: number) => new Map([[pull, heads.get(pull) ?? '']]);
    const halfA = pushTrain(cwd, main, only(13), 'split-40-a');
    const halfB = pushTrain(cwd, main, only(14), 'split-40-b');
    await startTrain(checkout, {
      ...trainStore(checkout, [
        ...[12, 13, 14, 15].map(pull => feeder(checkout, pull)),
        { number: 41, head: 'split-40-a', sha: halfA },
        { number: 42, head: 'split-40-b', sha: halfB },
      ]),
      'runs/9.json': trainRun(repo, 9, 'split-40-a', halfA, running),
      'runs/10.json': trainRun(repo, 10, 'split-40-b', halfB, running),
    });
    expect(await checkout.pushed('train', 800)).not.toBe('');
    expect(holds(origin, 'train', heads.get(15) ?? '')).toBe(true);
    expect(holds(origin, 'train', heads.get(12) ?? '')).toBe(false);
  });
});

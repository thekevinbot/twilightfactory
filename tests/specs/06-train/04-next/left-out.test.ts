/**
 * A pull request a second train left out, because it conflicts with another of that train's pull requests, is not kept
 * off the trains (#2721). Seen 2026-12-10: train-fix-2682 was asked for 15 pull requests and merged 11, and the 4 left
 * out rode no train after it, though each merged cleanly onto main. Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  git,
  land,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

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

/** What tf does with a pull request a second train couldn't merge (#2721). */
describe('A pull request left out of a second train', () => {
  /**
   * #12's train landed. #13 and #14 waited an hour and conflict with each other, so train-2 took #13 alone and is
   * testing. #14 merges onto main and was never on train-2, so the next regular train carries it.
   */
  test('It rides the next regular train', async () => {
    const hourAgo = new Date(Date.now() - 60 * 60_000);
    const checkout = await trainCheckout(repo, [12, 13, 14], {
      clash: [13, 14],
      committed: hourAgo,
    });
    const { cwd, heads, origin } = checkout;
    const train = pushTrain(
      cwd,
      checkout.main,
      new Map([[12, heads.get(12) ?? '']]),
      'train',
    );
    const main = land(cwd, train, 'Merge pull request #40 from acme/train');
    const second = pushTrain(
      cwd,
      main,
      new Map([[13, heads.get(13) ?? '']]),
      'train-2',
    );
    const now = { ...checkout, main };
    await startTrain(now, {
      ...trainStore(now, [
        feeder(now, 13),
        feeder(now, 14),
        { number: 41, head: 'train-2', sha: second },
      ]),
      'runs/10.json': trainRun(repo, 10, 'train-2', second, {
        status: 'in_progress',
        conclusion: null,
      }),
    });
    const deadline = Date.now() + 800;
    while (
      !holds(origin, 'train', heads.get(14) ?? '') &&
      Date.now() < deadline
    ) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    expect(holds(origin, 'train', heads.get(14) ?? '')).toBe(true);
    expect(holds(origin, 'train', heads.get(13) ?? '')).toBe(false);
  });
});

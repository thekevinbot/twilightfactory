/**
 * A failed train whose only pull request doesn't merge onto main settles. The build writes that pull request's head
 * under "Left out" in the train pull request's body, and the next tick reads it back and leaves the train alone (#2053).
 * The writer's line here and the reader's in `feeders.test.ts` are the same, so drift between them, which rebuilds the
 * train on every tick, fails one of the two. Read from the sync's copy of GitHub (#3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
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
const LEFT_OUT = "Left out, as they don't merge cleanly:";

/** Main holds a change that clashes with #12's in git, so the build ends with no pull request on the train (#2053). */
describe('A failed train whose only pull request conflicts on merge', () => {
  let checkout: Awaited<ReturnType<typeof trainCheckout>>;
  let main: string;
  let train: string;

  beforeEach(async () => {
    checkout = await trainCheckout(repo, [12]);
    main = pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'pr-12.txt',
    );
    train = pushTrain(checkout.cwd, main, new Map());
  }, 60_000);

  /**
   * GitHub still calls #12 clean; only git finds the conflict. The tick names #12's head under "Left out", in the line
   * `feeders.test.ts` seeds to show the next tick reads it back and leaves the train alone.
   */
  test('It writes the left-out pull request under "Left out" in the train pull request', async () => {
    const moved = { ...checkout, main };
    const left = feeder(checkout, 12);
    const { github, output } = await startTrain(moved, {
      ...trainStore(moved, [
        left,
        { number: TRAIN_PR, head: 'train', sha: train },
      ]),
      'runs/2.json': trainRun(repo, 2, 'train', train, {
        conclusion: 'failure',
      }),
    });
    expect(await trainTicks(output, 1, 800)).toBeGreaterThan(0);
    const edits = (await github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'PATCH' && absoluteUrl.endsWith(`/pulls/${TRAIN_PR}`),
    );
    expect(edits).toHaveLength(1);
    const { body } = JSON.parse(edits[0]?.body ?? '{}') as { body: string };
    expect(body.slice(body.indexOf(LEFT_OUT))).toBe(
      `${LEFT_OUT}\n- #12 at ${left.sha}`,
    );
    expect(checkout.branch('train')).toBe(train);
  });
});

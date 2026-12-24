/**
 * Under `merge = "train"` a train lands an issue agent's pull request, so tf opens it ready and turns no auto-merge on
 * (#1802). In a file of its own, as a file's loop starts ahead of its tests with one way of merging.
 */
import { describe, expect, test } from 'vitest';
import {
  autoMerged,
  commit,
  finished,
  WAIT_MS,
} from '../../../utils/delivery.ts';
import { warmTrain } from '../../../utils/train.ts';
import { until } from '../../../utils/until.ts';

warmTrain('acme/widgets', { merge: 'train' });

/** An issue's agent that finished with commits, under trains. */
describe('A finished issue agent under trains', () => {
  /** Under trains a train lands the pull request, so tf opens it ready without auto-merge (#1802, #1864). */
  test('has a ready pull request opened that fixes the issue, without auto-merge', async () => {
    const { github, opened } = await finished({
      merge: 'train',
      commits: dir => {
        commit(dir, 'a.txt', 'a\n', 'Fix');
      },
    });
    expect(await until(async () => (await opened()).length > 0, WAIT_MS)).toBe(
      true,
    );
    const [pull] = await opened();
    expect(pull).toMatchObject({ head: 'issue-12', base: 'main' });
    expect(pull.body).toContain('Fixes #12');
    expect(autoMerged(await github.requests())).toBe(false);
  });
});

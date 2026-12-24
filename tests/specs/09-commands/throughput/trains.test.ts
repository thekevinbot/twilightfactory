/**
 * `tf throughput` tracks trains over time (#3212): the ones that landed on main, the ones that failed, and the fix trains
 * each failure split into. It reads them from main alone, as it does merges (#1646): a split's branch, `split-<PR>-a`,
 * names the train that failed.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { landed, pushed, trained } from '../../../utils/history.ts';
import { checkout } from '../../../utils/repo.ts';

let cwd: string;
const ride = (
  branch: string,
  pull: number,
  riders: [pull: number, issue: number][],
  at: string,
) => {
  const prefix = branch === 'train' ? 'Train' : 'Fix train';
  for (const [, issue] of riders) {
    pushed(cwd, `issue-${issue}`, at);
  }
  trained(
    cwd,
    branch,
    riders.map(([rider, issue]) => [
      `${prefix}: pull request #${rider} from issue-${issue}`,
      `issue-${issue}`,
    ]),
    at,
  );
  landed(cwd, branch, pull, at);
};

const throughput = async (...args: string[]) =>
  (
    await runTf(
      cwd,
      { TZ: 'UTC' },
      'throughput',
      '--since',
      '2026-12-07',
      ...args,
    )
  ).stdout;

/**
 * A train of two lands. Train #30 fails and splits: its half `a` lands, its half `b` fails again and splits, and that
 * half's `ba` lands.
 */
describe('A day of trains, two of which failed', () => {
  beforeEach(async () => {
    ({ cwd } = await checkout('acme/widgets'));
    const two: [number, number][] = [
      [7, 5],
      [8, 6],
    ];
    ride('train', 20, two, '2026-12-07T10:00:00Z');
    ride('split-30-a', 31, [[9, 7]], '2026-12-07T11:00:00Z');
    ride('split-30-ba', 33, [[10, 8]], '2026-12-07T12:00:00Z');
  }, 60_000);

  /** Three of the five trains passed, and each failure lists what it split into and what came of it (#3212). */
  test('counts those that landed, those that failed and the fix trains each split into', async () => {
    const { days, trains, failures } = JSON.parse(await throughput('--json'));
    expect(days).toMatchObject([
      { merges: 4, trains: 3, failed: 2, splits: 3, passRate: 0.6 },
    ]);
    expect(trains).toEqual([
      {
        at: '2026-12-07T10:00:00.000Z',
        branch: 'train',
        pullRequest: 20,
        pullRequests: 2,
      },
      {
        at: '2026-12-07T11:00:00.000Z',
        branch: 'split-30-a',
        pullRequest: 31,
        pullRequests: 1,
      },
      {
        at: '2026-12-07T12:00:00.000Z',
        branch: 'split-30-ba',
        pullRequest: 33,
        pullRequests: 1,
      },
    ]);
    expect(failures).toEqual([
      {
        at: '2026-12-07T11:00:00.000Z',
        train: '#30',
        splits: [
          { branch: 'split-30-a', pullRequests: 1, landed: true },
          { branch: 'split-30-b', pullRequests: 1, landed: false },
        ],
      },
      {
        at: '2026-12-07T12:00:00.000Z',
        train: 'split-30-b',
        splits: [{ branch: 'split-30-ba', pullRequests: 1, landed: true }],
      },
    ]);
  });

  /** Landed, failed, split and the pass rate follow the merges' columns. */
  test('prints them in the row of their day', async () => {
    expect(await throughput()).toMatch(
      /^2026-12-07\s+4\s+4\s+4\s+\S+\s+3\s+2\s+3\s+60%/m,
    );
  });
});

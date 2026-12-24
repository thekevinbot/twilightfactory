/**
 * `tf throughput` counts flaky train failures (#3216): a train whose tests failed although every pull request on it later
 * landed unchanged. Nothing had to change for its tests to pass, so the failure was a flake. The worst specs come first,
 * so they get fixed first. The runs come from tf's copy of GitHub, never from GitHub (#3335).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { landed, pushed, trained } from '../../../utils/history.ts';
import { mainRun } from '../../../utils/store.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const DAY = '2026-12-07';
const RENDERS = 'tests/widget.test.ts > It renders the widget';
const SAVES = 'tests/widget.test.ts > It saves the widget';
const LOADS = 'tests/loader.test.ts > It loads';

const tf = warmLoop('acme/widgets', { env: { TZ: 'UTC' } });

const failed = (id: number, sha: string, branch: string, tests: string[]) => ({
  [`runs/${id}.json`]: mainRun(id, sha, {
    workflow: 'train-tests.yml',
    event: 'pull_request',
    branch,
    conclusion: 'failure',
    createdAt: `${DAY}T10:10:00Z`,
    startedAt: `${DAY}T10:10:00Z`,
    updatedAt: `${DAY}T10:15:00Z`,
    jobs: [
      {
        id: id * 10,
        name: 'Train tests',
        status: 'completed',
        conclusion: 'failure',
        failures: tests.map(name => ({ test: name, message: 'expected 1' })),
      },
    ],
  }),
});

const throughput = async (...args: string[]) =>
  (await runTf(tf().cwd, tf().env, 'throughput', '--since', DAY, ...args))
    .stdout;

/**
 * Three trains failed. The first, of #5 and #6, failed two tests; the second, of #5 alone, failed one of them again. Both
 * pull requests then landed as they were. The third, of #7, failed a test that a new commit fixed before #7 landed.
 */
describe('Trains that failed', () => {
  beforeEach(async () => {
    const { cwd, seed } = tf();
    const at = `${DAY}T09:00:00Z`;
    const rider = (number: number, head: string): [string, string] => [
      `Train: pull request #${number} from issue-${number}`,
      head,
    ];
    const five = rider(5, pushed(cwd, 'issue-5', at));
    const six = rider(6, pushed(cwd, 'issue-6', at));
    const seven = rider(7, pushed(cwd, 'issue-7', at));
    const both = trained(cwd, 'train', [five, six], at);
    const alone = trained(cwd, 'split-40-a', [five], at);
    const broken = trained(cwd, 'split-40-b', [seven], at);
    const fixed = rider(7, pushed(cwd, 'issue-7', `${DAY}T11:00:00Z`));
    const end = `${DAY}T12:00:00Z`;
    trained(cwd, 'train-2', [five, six, fixed], end);
    landed(cwd, 'train-2', 41, end);
    await seed({
      ...failed(101, both, 'train', [RENDERS, SAVES]),
      ...failed(102, alone, 'split-40-a', [RENDERS]),
      ...failed(103, broken, 'split-40-b', [LOADS]),
    });
  }, 60_000);

  /** The failure a new commit fixed was real, so its test counts nowhere (#3216). */
  test('with no change to their pull requests count per day and per failing test, flakiest first', async () => {
    expect(JSON.parse(await throughput('--json')).flakes).toEqual({
      days: [{ day: DAY, failures: 2 }],
      tests: [
        { test: RENDERS, failures: 2 },
        { test: SAVES, failures: 1 },
      ],
    });
  });

  /** One row each under the other tables, with how many trains it failed. */
  test('print each flaky test with its failures', async () => {
    const printed = await throughput();
    expect(printed).toMatch(new RegExp(`^${RENDERS}\\s+2$`, 'm'));
    expect(printed).toMatch(new RegExp(`^${SAVES}\\s+1$`, 'm'));
    expect(printed).not.toContain(LOADS);
  });
});

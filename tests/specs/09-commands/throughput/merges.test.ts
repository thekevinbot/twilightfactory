/**
 * `tf throughput` counts what landed on `main` from git alone, so it needs no loop, no stored state and no GitHub
 * (#1646). Kevin reads from it how many issues a day delivers and how long a pull request waits.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { landed, merged, pushed, trained } from '../../../utils/history.ts';
import { checkout } from '../../../utils/repo.ts';
import { dated, git } from '../../../utils/train-git.ts';

let cwd: string;
beforeEach(async () => {
  ({ cwd } = await checkout('acme/widgets'));
}, 60_000);

const throughput = async (since: string, args: string[] = [], TZ = 'UTC') =>
  (await runTf(cwd, { TZ }, 'throughput', '--since', since, ...args)).stdout;

const report = async (since: string, TZ?: string) =>
  JSON.parse(await throughput(since, ['--json'], TZ));

const issues = ({
  merges,
}: {
  merges: { pullRequest: number; issue: number | null }[];
}) => merges.map(({ pullRequest, issue }) => [pullRequest, issue]);

/** Three pull requests, each merged on its own: two on one day, 90 minutes apart, and one the next. */
describe('Pull requests merged one by one', () => {
  beforeEach(() => {
    merged(cwd, 'issue-5', 7, '2026-12-07T10:00:00Z', 10);
    merged(cwd, 'agent-tests-speed', 8, '2026-12-07T11:30:00Z', 4);
    merged(cwd, 'issue-6', 9, '2026-12-08T09:30:00Z');
  }, 60_000);

  /** A branch that isn't `issue-<N>` counts with no issue. With no trains a day has no pass rate (#3212). */
  test('count per day, with their issues, lines and the gap between them', async () => {
    const found = await report('2026-12-07');
    const noTrains = {
      medianLeadMinutes: null,
      medianWaitMinutes: 0,
      trains: 0,
      failed: 0,
      splits: 0,
      passRate: null,
    };
    expect(found.days).toEqual([
      {
        day: '2026-12-07',
        merges: 2,
        issues: 1,
        lines: 14,
        medianGapMinutes: 90,
        ...noTrains,
      },
      {
        day: '2026-12-08',
        merges: 1,
        issues: 1,
        lines: 1,
        medianGapMinutes: 1320,
        ...noTrains,
      },
    ]);
    expect(issues(found)).toEqual([
      [7, 5],
      [8, null],
      [9, 6],
    ]);
  });

  /** Without `--json` a person reads it, one aligned row per day. */
  test('print as a row per day', async () => {
    expect(await throughput('2026-12-07')).toMatch(
      /^2026-12-07\s+2\s+1\s+14\s+1h30m\b/m,
    );
  });
});

/** Merges at 2am and 9pm in New York on the 10th, the second already the 11th in UTC, and one on the 11th. */
describe('A day', () => {
  beforeEach(() => {
    merged(cwd, 'issue-5', 7, '2026-12-10T02:00:00-05:00');
    merged(cwd, 'issue-6', 8, '2026-12-10T21:00:00-05:00');
    merged(cwd, 'issue-7', 9, '2026-12-11T09:00:00-05:00');
  }, 60_000);

  /** Kevin's evening is one day to him, and `--since` names his day too (#3206). */
  test("runs midnight to midnight in the machine's own time zone", async () => {
    const { days } = await report('2026-12-10', 'America/New_York');
    expect(
      days.map(({ day, merges }: { day: string; merges: number }) => [
        day,
        merges,
      ]),
    ).toEqual([
      ['2026-12-10', 2],
      ['2026-12-11', 1],
    ]);
  });
});

/** A train of two at 10:00, one pull request pushed two hours before and one half an hour before. */
describe('Pull requests a train lands', () => {
  beforeEach(() => {
    const at = '2026-12-07T10:00:00Z';
    pushed(cwd, 'issue-5', '2026-12-07T08:00:00Z');
    pushed(cwd, 'issue-6', '2026-12-07T09:30:00Z');
    trained(
      cwd,
      'train',
      [
        ['Train: pull request #7 from issue-5', 'issue-5'],
        ['Train: pull request #8 from issue-6', 'issue-6'],
      ],
      at,
    );
    landed(cwd, 'train', 9, at);
  }, 60_000);

  /** Main's own merges are trains, so counting those would hide what each carried (#1937). Its wait runs from its last push (#3217). */
  test('count one by one, each with its issue and how long it waited', async () => {
    const found = await report('2026-12-07');
    expect(issues(found)).toEqual([
      [7, 5],
      [8, 6],
    ]);
    expect(
      found.merges.map(
        ({ waitMinutes }: { waitMinutes: number }) => waitMinutes,
      ),
    ).toEqual([120, 30]);
    expect(found.days).toMatchObject([
      { merges: 2, issues: 2, lines: 2, medianWaitMinutes: 75 },
    ]);
  });

  /** The wait is the row's last column, after the trains' own. */
  test('print their median wait in the row of their day', async () => {
    const printed = await throughput('2026-12-07');
    expect(printed).toMatch(
      /^day\s+merges\s+issues\s+lines\s+gap\s+trains\s+failed\s+splits\s+pass\s+lead\s+wait\b/m,
    );
    expect(printed).toMatch(
      /^2026-12-07\s+2\s+2\s+2\s+0m\s+1\s+0\s+0\s+100%\s+-\s+1h15m\b/m,
    );
  });
});

/** Every other name a train has had: a second train, a failed train's half, a fork and the old fix train. */
describe('Pull requests other trains land', () => {
  const at = '2026-12-07T10:00:00Z';

  /** Fix trains once merged without naming the branch, and those pull requests went uncounted (#2723, #2727). */
  describe('one on each', () => {
    beforeEach(() => {
      const trains: [string, string, string][] = [
        ['train-2', 'Train: pull request #7 from issue-5', 'issue-5'],
        ['split-40-a', 'Fix train: pull request #8 from issue-6', 'issue-6'],
        ['fork-41', 'Fix train: pull request #9', 'issue-7'],
        ['train-fix-42', 'Fix train: pull request #10', 'issue-8'],
      ];
      for (const [index, [train, subject, branch]] of trains.entries()) {
        pushed(cwd, branch, at);
        trained(cwd, train, [[subject, branch]], at);
        landed(cwd, train, 20 + index, at);
      }
    }, 60_000);

    /** The pull request counts, never the train that carried it. */
    test('count like any other', async () => {
      const found = await report('2026-12-07');
      expect(found.days).toMatchObject([{ merges: 4, issues: 4, lines: 4 }]);
      expect(issues(found)).toEqual([
        [7, 5],
        [8, 6],
        [9, 7],
        [10, 8],
      ]);
    });
  });

  /** The branch of #8 is gone. All that names it is main's merge into it, which the train then carried. */
  describe('whose branch is gone and whose merge names none', () => {
    beforeEach(() => {
      pushed(cwd, 'issue-6', at);
      const when = new Date(at);
      dated(cwd, when, 'commit', '-q', '--allow-empty', '-m', 'main moves');
      git(cwd, 'checkout', '-q', 'issue-6');
      const merge = ['merge', '-q', '--no-ff', '-m'];
      dated(cwd, when, ...merge, 'Merge origin/main into issue-6', 'main');
      git(cwd, 'checkout', '-q', 'main');
      const rider: [string, string] = ['Fix train: pull request #8', 'issue-6'];
      trained(cwd, 'train-fix-42', [rider], at);
      landed(cwd, 'train-fix-42', 43, at);
      git(cwd, 'branch', '-q', '-D', 'issue-6');
    }, 60_000);

    /** Read from git alone, as a merged branch is deleted soon after (#3208). */
    test('still count for their issue', async () => {
      expect(issues(await report('2026-12-07'))).toEqual([[8, 6]]);
    });
  });
});

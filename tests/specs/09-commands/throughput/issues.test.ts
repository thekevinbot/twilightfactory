/**
 * What `tf throughput` knows of the issues behind the merges: how long each took from being opened to its merge (#3210),
 * and the bugs filed and fixed (#3211). Both come from the copy of GitHub tf's loop holds (#2693, #1474).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { merged } from '../../../utils/history.ts';
import { storedIssue } from '../../../utils/store.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo, { env: { TZ: 'UTC' } });

const throughput = async (...args: string[]) =>
  (
    await runTf(
      tf().cwd,
      tf().env,
      'throughput',
      '--since',
      '2026-12-07',
      ...args,
    )
  ).stdout;

const filed = (number: number, labels: string[], createdAt: string) => ({
  [`issues/${number}.json`]: storedIssue(repo, number, { labels, createdAt }),
});

/** Issue #2 merged two days after it opened, and a branch of no issue an hour after it. */
describe('The time from an issue opening to its merge', () => {
  beforeEach(async () => {
    const { cwd, seed } = tf();
    merged(cwd, 'issue-2', 7, '2026-12-07T00:00:00Z');
    merged(cwd, 'agent-tests-speed', 8, '2026-12-07T01:00:00Z');
    await seed(filed(2, [], '2026-12-05T00:00:00Z'));
  }, 60_000);

  /** Each merge from an issue's branch carries it, and its day the median. A merge with no issue has none (#3210). */
  test('is on its merge, and the median on its day', async () => {
    expect(JSON.parse(await throughput('--json'))).toMatchObject({
      days: [{ day: '2026-12-07', medianLeadMinutes: 2880 }],
      merges: [
        { pullRequest: 7, issue: 2, leadMinutes: 2880 },
        { pullRequest: 8, issue: null, leadMinutes: null },
      ],
    });
  });

  /** In hours and minutes, before the wait. */
  test('prints in the row of its day', async () => {
    expect(await throughput()).toMatch(
      /^2026-12-07\s+2\s+1\s+2\s+1h00m\s+0\s+0\s+0\s+-\s+48h00m\b/m,
    );
  });
});

/**
 * Bugs #23 and #25 and tf's own issue #26 for a failing main land fixes. #23 was filed before the first day, #31 has no
 * fix, and #32 is no bug.
 */
describe('Bugs', () => {
  beforeEach(async () => {
    const { cwd, seed } = tf();
    merged(cwd, 'issue-23', 10, '2026-12-07T10:00:00Z');
    merged(cwd, 'issue-25', 7, '2026-12-07T11:00:00Z');
    merged(cwd, 'issue-26', 8, '2026-12-08T10:00:00Z');
    merged(cwd, 'issue-32', 9, '2026-12-08T11:00:00Z');
    await seed({
      ...filed(23, ['bug'], '2026-12-01T08:00:00Z'),
      ...filed(25, ['bug'], '2026-12-07T08:00:00Z'),
      ...filed(26, ['red', 'claim'], '2026-12-07T09:00:00Z'),
      ...filed(31, ['bug'], '2026-12-08T08:00:00Z'),
      ...filed(32, [], '2026-12-07T08:00:00Z'),
    });
  }, 60_000);

  /** A bug is fixed on the day its branch lands. A failing main is tf's own to file, so it never counts as a bug (#3211). */
  test('filed and fixed count per day, apart from a failing main', async () => {
    expect(JSON.parse(await throughput('--json')).bugs).toEqual([
      {
        day: '2026-12-07',
        bugsFiled: 1,
        bugsFixed: 2,
        redFiled: 1,
        redFixed: 0,
      },
      {
        day: '2026-12-08',
        bugsFiled: 1,
        bugsFixed: 0,
        redFiled: 0,
        redFixed: 1,
      },
    ]);
  });

  /** A table of their own under the merges'. */
  test('print as a row per day', async () => {
    expect(await throughput()).toMatch(/^2026-12-08\s+1\s+0\s+0\s+1$/m);
  });
});

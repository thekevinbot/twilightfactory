/**
 * `tf throughput` reports the time `main` spends failing. Unlike the merges it counts, that comes from main's tests runs,
 * which tf's loop reads from the sync's copy of GitHub (#3218, #3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { merged } from '../../../utils/history.ts';
import { mainRun } from '../../../utils/store.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const tf = warmLoop('acme/widgets', { env: { TZ: 'UTC' } });

// A tests run on main that finished at `at`.
const run = (id: number, conclusion: string, at: string) => ({
  [`runs/${id}.json`]: mainRun(id, `${id}`.padStart(40, '0'), {
    conclusion,
    createdAt: at,
    startedAt: at,
    updatedAt: at,
  }),
});

/** Main failed twice, the second time past midnight, and passed after each. One pull request merged on the first day. */
describe('Time main spent failing', () => {
  beforeEach(async () => {
    const { cwd, seed } = tf();
    merged(cwd, 'issue-5', 7, '2026-12-07T10:00:00Z');
    await seed({
      ...run(1, 'success', '2026-12-07T09:00:00Z'),
      ...run(2, 'failure', '2026-12-07T11:00:00Z'),
      ...run(3, 'failure', '2026-12-07T12:20:00Z'),
      ...run(4, 'success', '2026-12-07T13:20:00Z'),
      ...run(5, 'failure', '2026-12-07T23:00:00Z'),
      ...run(6, 'cancelled', '2026-12-08T01:00:00Z'),
      ...run(7, 'success', '2026-12-08T01:30:00Z'),
    });
  }, 60_000);

  /**
   * Main fails from its first failed run to the next passing one, whatever was cancelled between (#3218). A spell is
   * split at midnight, and a day main failed on with no merges still shows.
   */
  test('is counted per day and listed as spells, reading nothing from GitHub', async () => {
    const { cwd, env, github } = tf();
    const { stdout } = await runTf(
      cwd,
      env,
      'throughput',
      '--since',
      '2026-12-07',
      '--json',
    );
    const { days, failing } = JSON.parse(stdout);
    expect(failing).toEqual([
      {
        from: '2026-12-07T11:00:00Z',
        to: '2026-12-07T13:20:00Z',
        minutes: 140,
      },
      {
        from: '2026-12-07T23:00:00Z',
        to: '2026-12-08T01:30:00Z',
        minutes: 150,
      },
    ]);
    expect(days).toMatchObject([
      { day: '2026-12-07', merges: 1, failingMinutes: 200 },
      { day: '2026-12-08', merges: 0, failingMinutes: 90 },
    ]);
    expect(
      (await github.requests()).filter(({ method }) => method === 'GET'),
    ).toEqual([]);
  });

  /** A day's failing time needs main's state as the day began, so the last run before it counts too (#3218). */
  test('counts a spell that began before the first day', async () => {
    const { cwd, env } = tf();
    const { stdout } = await runTf(
      cwd,
      env,
      'throughput',
      '--since',
      '2026-12-08',
      '--json',
    );
    expect(JSON.parse(stdout).days).toMatchObject([
      { day: '2026-12-08', merges: 0, failingMinutes: 90 },
    ]);
  });
});

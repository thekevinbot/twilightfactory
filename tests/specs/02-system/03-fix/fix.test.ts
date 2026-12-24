/**
 * A failed tests run on main starts a fixer on the commit it tested, one fixer at a time (#2464). tf files a `red`
 * issue with `claim` for that commit, and the issue's agent is the fixer. tf reads the failure from the sync's copy of
 * GitHub and writes only the issue (#3396).
 */
import { describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import { sameTree } from '../../../utils/repo.ts';
import { mainRun } from '../../../utils/store.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const OLDER = 'a'.repeat(40);
const MAIN_ENDED = /^tick: main /m;
const tf = warmLoop(repo);

// tf's loop once its store holds `files` beside main's head, with GitHub answering only its writes.
const loop = async (
  files: (head: string, cwd: string) => Record<string, unknown>,
) => {
  const { cwd, sha, github, output, seed } = tf();
  await seed({
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    ...files(sha, cwd),
  });
  const filed = async () =>
    (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/issues`),
      )
      .map(
        ({ body }) =>
          JSON.parse(body ?? '{}') as {
            title: string;
            body: string;
            labels: string[];
          },
      );
  const writes = async (ms: number, done: () => Promise<boolean>) => {
    await until(done, ms);
    return github.writes();
  };
  return { sha, filed, writes, output };
};

/** A failed run on main with no fixer open (#2464). */
describe('Filing a fixer', () => {
  /** Main's last run, 7, failed on its head: tf files the fixer's issue naming that run and commit, labeled red and claim. */
  test('It files a red claim issue for the commit a failed run on main tested', async () => {
    const { sha, filed, writes } = await loop(head => ({
      'runs/7.json': mainRun(7, head, { conclusion: 'failure' }),
    }));
    await writes(700, async () => (await filed()).length > 0);
    const [issue, ...more] = await filed();
    expect(more).toEqual([]);
    expect(issue?.labels).toEqual(['red', 'claim']);
    expect(issue?.title).toContain(sha.slice(0, 7));
    expect(issue?.body).toContain(`https://github.com/${repo}/actions/runs/7`);
  });

  /** The issue lists the run's failed jobs and tests, so the fixer starts from what broke, not from the logs (#1643). */
  test("The fixer's issue lists the failed jobs and tests of the run", async () => {
    const { filed, writes } = await loop(head => ({
      'runs/7.json': mainRun(7, head, {
        conclusion: 'failure',
        jobs: [
          {
            id: 70,
            name: 'tests (1)',
            status: 'completed',
            conclusion: 'failure',
            step: 'Run specs',
            failures: [{ test: 'It shows help', message: 'expected help' }],
          },
          {
            id: 71,
            name: 'tests (2)',
            status: 'completed',
            conclusion: 'success',
          },
        ],
      }),
    }));
    await writes(700, async () => (await filed()).length > 0);
    const [issue] = await filed();
    expect(issue?.body).toContain('Failed jobs:');
    expect(issue?.body).toContain('- tests (1): failure, in step `Run specs`');
    expect(issue?.body).toContain('It shows help');
    expect(issue?.body).not.toContain('tests (2)');
  });
});

/** Fixers go one at a time: the next failure waits for the open one's fix to land (#2464). */
describe('One fixer at a time', () => {
  /** A red issue is still open, so the failure on main's head waits and tf files nothing yet. */
  test('It files no second fixer issue while one is open', async () => {
    const { filed, writes, output } = await loop(head => ({
      'runs/7.json': mainRun(7, head, { conclusion: 'failure' }),
      'issues/5.json': {
        number: 5,
        title: `Fix main at ${OLDER.slice(0, 7)}`,
        state: 'open',
        labels: ['red', 'claim'],
      },
    }));
    // The end of main's pass, which files the issue or starts the run.
    await writes(900, async () => MAIN_ENDED.test(output()));
    expect(output()).toMatch(MAIN_ENDED);
    expect(await filed()).toEqual([]);
  });
});

/** tf skips a rerun of main when a fix's own run already tested main's code (#498, #820). */
describe('A fix that passed', () => {
  /** The run failed on an older commit; main's head has the tree of the merged fix, whose own run passed. A rerun would test the same code twice. */
  test("It doesn't rerun main when its head is the latest fix's code and that fix's run passed", async () => {
    const { writes, output } = await loop((_head, cwd) => {
      const fix = sameTree(cwd);
      return {
        'runs/7.json': mainRun(7, OLDER, { conclusion: 'failure' }),
        'runs/8.json': mainRun(8, fix, {
          branch: 'issue-5',
          createdAt: '2026-12-14T01:00:00Z',
        }),
        'issues/5.json': {
          number: 5,
          title: 'Fix main',
          state: 'closed',
          labels: ['red'],
        },
        'pull-requests/6.json': {
          number: 6,
          head: 'issue-5',
          headSha: fix,
          state: 'merged',
          mergedAt: '2026-12-14T02:00:00Z',
          labels: ['run-ci'],
        },
        // tf marked the failed commit when it filed the fixer, issue 5, which has since closed.
        [`statuses/${OLDER}.json`]: {
          sha: OLDER,
          statuses: [
            {
              id: 1,
              context: 'tf/red-issue',
              state: 'success',
              createdAt: '2026-12-14T00:10:00Z',
            },
          ],
        },
      };
    });
    // The end of main's pass, which files the issue or starts the run.
    const sent = await writes(900, async () => MAIN_ENDED.test(output()));
    expect(sent).toEqual([]);
    expect(output()).toMatch(MAIN_ENDED);
  });
});

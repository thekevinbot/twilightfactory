/**
 * GitHub's count of open blockers on an issue decides whether tf marks it blocked (#2165, #2378). GitHub keeps counting
 * a closed blocker in its total, so only the open count may mark a row. Read from `tf state` and `tf pane`, which ask
 * tf's loop as the mod does, with the issues in the sync's store (#3396).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, test } from 'vitest';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';

const issue = (number: number, more: Record<string, unknown> = {}) => ({
  number,
  title: `title ${number}`,
  body: '',
  state: 'open',
  labels: [],
  author: 'thekevinbot',
  url: `https://github.com/${repo}/issues/${number}`,
  createdAt: '2026-12-14T00:00:00Z',
  ...more,
});

let cwd: string;
let env: Record<string, string>;
beforeAll(async () => {
  const made = await checkout(repo);
  ({ cwd } = made);
  const github = await idleGitHub(repo, made.sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha: made.sha },
    'runs/1.json': mainRun(1, made.sha),
    [`statuses/${made.sha}.json`]: { sha: made.sha, statuses: [] },
    // #3 has an open blocker, #5; #4's only blocker, #6, has closed.
    'issues/3.json': issue(3, { blockedBy: 1, blockers: [5] }),
    'issues/4.json': issue(4, { blockedBy: 0, blockers: [6] }),
    'issues/5.json': issue(5),
    'issues/6.json': issue(6, {
      state: 'closed',
      closedAt: '2026-12-14T01:00:00Z',
      stateReason: 'completed',
    }),
    // Epic #120's sub-issue #90 has an open blocker; #122's has closed.
    'issues/120.json': issue(120),
    'issues/90.json': issue(90, { parent: 120, blockedBy: 1, blockers: [5] }),
    'issues/122.json': issue(122, { parent: 120, blockedBy: 0, blockers: [6] }),
  });
  const loop = await runLoop(cwd, github.env);
  ({ env } = loop);
  return async () => {
    loop.stop();
    await github.stop();
  };
}, 60_000);

// A loop just started answers once its socket is up.
const tf = async (args: string[], ms = 800): Promise<string> => {
  try {
    return (
      await promisify(execFile)('tf', args, {
        cwd,
        env: { ...process.env, ...env },
      })
    ).stdout;
  } catch (error) {
    if (ms <= 0) {
      throw error;
    }
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
    return tf(args, ms - 25);
  }
};

/** An issue's rows carry whether an open issue still blocks it. */
describe('A blocked issue', () => {
  /** #3 has an open blocker and is marked blocked. #4's only blocker has closed, so it is not. */
  test('tf state marks an issue only while an open issue blocks it', async () => {
    const rows: { number: number; blocked?: true }[] = JSON.parse(
      await tf(['state', '--json']),
    ).issues;
    expect(
      rows
        .filter(({ number }) => number === 3 || number === 4)
        .map(({ number, blocked }) => ({ number, blocked }))
        .toSorted((a, b) => a.number - b.number),
    ).toEqual([
      { number: 3, blocked: true },
      { number: 4, blocked: undefined },
    ]);
  });

  /** In the pane, sub-issue #90 with an open blocker is marked blocked; #122 and the epic #120 are not. */
  test('The pane marks a sub-issue blocked only while an open issue blocks it', async () => {
    const issues: {
      number: number;
      blocked?: boolean;
      subIssues?: { number: number; blocked?: boolean }[];
    }[] = JSON.parse(await tf(['pane', '--json'])).state.issues;
    const rows = [
      ...issues,
      ...issues.flatMap(({ subIssues = [] }) => subIssues),
    ];
    const blocked = (number: number) =>
      rows.find(row => row.number === number)?.blocked ?? false;
    expect({ 90: blocked(90), 120: blocked(120), 122: blocked(122) }).toEqual({
      90: true,
      120: false,
      122: false,
    });
  });
});

/**
 * What tf's loop costs while nothing happens. It runs all day beside the agents on one machine and one GitHub token, so
 * an idle loop must start few processes, hold little memory, ask GitHub nothing and still answer at once (#1377, #2236,
 * #3697).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { beforeAll, describe, expect, test } from 'vitest';
import { timed } from '../../utils/budget.ts';
import { runTf } from '../../utils/command.ts';
import { tfStatus } from '../../utils/loop.ts';
import { countingGit, treeMb } from '../../utils/processes.ts';
import { mainRun, storedIssue } from '../../utils/store.ts';
import { openPull } from '../../utils/train.ts';
import { sharedLoop } from '../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const MERGED = 300;
const OPEN = Array.from({ length: 5 }, (_, index) => 101 + index);
const REFRESH_MS = 1000;
const MEASURED_MS = 5000;

const GIT_PER_SECOND = 20;
const SLOWEST_MS = 250;
const MEMORY_MB = 180;

const git = countingGit();

// Issue `number`'s worktree, a commit ahead of main and pushed, its agent done.
const delivered = (cwd: string, number: number) => {
  const branch = `issue-${number}`;
  const dir = path.join(cwd, '.worktrees', branch);
  const run = (at: string, ...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=tf',
        '-c',
        'user.email=tf@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  run(cwd, 'worktree', 'add', '-q', '-b', branch, dir, 'origin/main');
  run(dir, 'commit', '-q', '--allow-empty', '-m', `Fix #${number}`);
  run(dir, 'update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
  mkdirSync(path.join(dir, '.state', 'agent'), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  writeFileSync(
    path.join(dir, '.state', 'agent', 'agent.json'),
    `${JSON.stringify({ state: 'complete', tries: 1 })}\n`,
  );
  return run(dir, 'rev-parse', 'HEAD');
};

const tf = sharedLoop(
  repo,
  async ({ cwd, sha, env, seed }) => {
    const pulls = OPEN.map(number =>
      openPull(repo, number + 100, `issue-${number}`, delivered(cwd, number), {
        autoMerge: true,
        closes: [number],
      }),
    );
    await seed({
      'runs/1.json': mainRun(1, sha),
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      'merge-states.json': {
        pullRequests: pulls.map(({ number, headSha }) => ({
          number,
          head: headSha,
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'BLOCKED',
        })),
      },
      ...Object.fromEntries(
        OPEN.map(number => [
          `issues/${number}.json`,
          storedIssue(repo, number, { labels: ['claim'] }),
        ]),
      ),
      ...Object.fromEntries(
        pulls.map(pull => [`pull-requests/${pull.number}.json`, pull]),
      ),
      ...Object.fromEntries(
        Array.from({ length: MERGED }, (_, index) => [
          `pull-requests/${1000 + index}.json`,
          openPull(repo, 1000 + index, `issue-${1000 + index}`, sha, {
            state: 'merged',
          }),
        ]),
      ),
    });
    await tfStatus(cwd, env, 15_000);
  },
  {
    config: 'merge = "main"\n',
    env: { TF_REFRESH_MS: String(REFRESH_MS), PATH: git.PATH },
  },
);

/** Five delivered issues with their pull requests waiting on their tests, after 300 merged ones. */
describe('An idle loop', () => {
  let gitStarts: string[] = [];
  let seconds = 0;
  const answers: number[] = [];
  const held: number[] = [];
  let requests: string[] = [];

  beforeAll(async () => {
    const { cwd, env, pid, github } = tf();
    // The commands timed below start git too, and theirs isn't the loop's.
    const own = { ...env, PATH: process.env.PATH ?? '' };
    await sleep(2 * REFRESH_MS);
    const sent = (await github.requests()).length;
    const before = git.starts().length;
    const started = performance.now();
    while (performance.now() - started < MEASURED_MS) {
      answers.push(await timed(() => runTf(cwd, own, 'settings', '--json')));
      held.push(treeMb(pid));
    }
    seconds = (performance.now() - started) / 1000;
    gitStarts = git.starts().slice(before);
    requests = (await github.requests())
      .slice(sent)
      .map(({ method, absoluteUrl }) => `${method} ${absoluteUrl}`);
  }, 60_000);

  /** Each start blocks the loop's thread, and it once started one per closed pull request on every tick (#3697). */
  test(`starts at most ${GIT_PER_SECOND} git processes a second`, () => {
    // It does look at its worktrees, so a count of none would mean the counting broke.
    expect(gitStarts).not.toEqual([]);
    expect(
      gitStarts.length / seconds,
      `git started: ${JSON.stringify(gitStarts)}`,
    ).toBeLessThanOrEqual(GIT_PER_SECOND);
  });

  /** A command that lands while the loop is busy waits it out, so the slowest answer shows a stall (#3697). */
  test(`answers every command within ${SLOWEST_MS} ms`, () => {
    expect(
      Math.max(...answers),
      `ms per answer: ${JSON.stringify(answers)}`,
    ).toBeLessThanOrEqual(SLOWEST_MS);
  });

  /** The loop and every process under it, at the middle of the samples (#2236). */
  test(`holds at most ${MEMORY_MB} MB`, () => {
    const middle = held.toSorted((a, b) => a - b)[Math.floor(held.length / 2)];
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThanOrEqual(MEMORY_MB);
  });

  /** The sync is GitHub's one reader, and nothing here is due a write: the loop once asked per issue on each tick (#1377). */
  test('asks GitHub nothing', () => {
    expect(requests).toEqual([]);
  });
});

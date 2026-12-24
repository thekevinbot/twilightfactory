/**
 * A failed train or fix train of one pull request names that pull request the culprit and starts its agent, whose task
 * carries the failed run (#1805, #1856, #2379). The task comes from the sync's copy of the run: its failed job, the
 * failing tests with their whole messages, and the job's annotations (#3356, #3394). Each spec runs `tf run` on a local
 * origin with a seeded store, and reads the task with `tf prompt`.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { beforeEach, describe, expect, test } from 'vitest';
import { seedStore } from '../../../utils/store.ts';
import {
  feeder,
  openPull,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import {
  pushCommit,
  pushHeads,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo, { refreshMs: 100 });
const FAILING_TEST = 'tests/specs/widget.test.ts > It renders the widget';
const FAILURE = 'AssertionError: expected 1 to be 2';
const ANNOTATION = 'The runner has received a shutdown signal.';
// A pane spec's failure: its assertion, then the captured screen, whose last rows show the cause (#3356).
const SCREEN = Array.from({ length: 30 }, (_, row) => `screen row ${row + 1}`);

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;
type Loop = Awaited<ReturnType<typeof startTrain>>;

// Run `id` on `branch` at `sha`, failed just now, after the checkout's commits, with one failed job.
const failedRun = (id: number, branch: string, sha: string) =>
  trainRun(repo, id, branch, sha, {
    conclusion: 'failure',
    updatedAt: new Date().toISOString(),
    jobs: [
      {
        id: id * 10,
        name: 'Train tests',
        status: 'completed',
        conclusion: 'failure',
        step: 'Run tests',
        failures: [
          { test: FAILING_TEST, message: [FAILURE, ...SCREEN].join('\n') },
        ],
        annotations: [ANNOTATION],
      },
    ],
  });

const startsOf = (loop: Loop, number: number) =>
  loop.starts().filter(start => start.kind === 'pr' && start.number === number);

const task = async (checkout: Checkout, loop: Loop, number: number) =>
  (
    await promisify(execFile)('tf', ['prompt', 'pr', String(number)], {
      cwd: checkout.cwd,
      env: { ...process.env, ...loop.env },
    })
  ).stdout;

/** Train #40 of #12 alone failed, and tf has started #12's agent. */
describe("The agent of a failed train's lone culprit", () => {
  const start = async () => {
    const checkout = await trainCheckout(repo, [12]);
    pushHeads(checkout.cwd, checkout.heads);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { number: 40, head: 'train', sha },
      ]),
      'runs/7.json': failedRun(7, 'train', sha),
    });
    await until(() => startsOf(loop, 12).length > 0, 10_000);
    return { checkout, loop, sha };
  };
  let at: Awaited<ReturnType<typeof start>>;
  beforeEach(async () => {
    at = await start();
  }, 60_000);

  /**
   * Someone renames the pull request while its agent works, so tf looks at it again. The failed run still names it the
   * culprit, but a second agent must not start in the worktree the first works in (#1805).
   */
  test('It starts once, in its worktree, though tf looks at its pull request again', async () => {
    const { checkout, loop } = at;
    const before = loop.output().length;
    const { sha } = feeder(checkout, 12);
    await seedStore(checkout.cwd, {
      'pull-requests/12.json': openPull(repo, 12, 'issue-12', sha, {
        title: 'Renamed',
      }),
    });
    const since = () => loop.output().slice(before);
    const settled = await settledAfter(since, /^changed: issues$/m);
    expect(startsOf(loop, 12).map(({ dir }) => dir)).toEqual([
      `${checkout.cwd}/.worktrees/issue-12`,
    ]);
    expect(settled).toBe(true);
  });

  /**
   * Its task links the run, names the head it failed at, and carries the failing test with its whole message and the
   * job's annotation (#3356, #3394). It also leaves failures main's tested head shares to main's fixer, as AGENTS.md
   * says to keep to your own change (#3486).
   */
  test("Its task carries the failed run, its failing test's whole message and the job's annotation", async () => {
    const { checkout, loop, sha } = at;
    const prompt = await task(checkout, loop, 12);
    expect(prompt).toContain(`https://github.com/${repo}/actions/runs/7`);
    expect(prompt).toContain(sha);
    expect(prompt).toContain(FAILING_TEST);
    expect(prompt).toContain(FAILURE);
    expect(prompt).toContain(`  - ${ANNOTATION}`);
    for (const row of SCREEN) {
      expect(prompt).toContain(row);
    }
    expect(prompt).toContain(
      "A failure that also fails on main's tested head is not yours to fix",
    );
    expect(prompt).not.toContain('Every failure below is yours to fix');
  });
});

/** When a failed train or fix train of #12 alone starts its agent, and with which run. */
describe("A culprit's agent", () => {
  /** A tf comment from before the failed run answered an older failure, so the new run still starts the agent (#2048). */
  test('It starts though tf commented on the pull request before the failed run', async () => {
    const checkout = await trainCheckout(repo, [12]);
    pushHeads(checkout.cwd, checkout.heads);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [{ number: 40, head: 'train', sha }]),
      'pull-requests/12.json': openPull(
        repo,
        12,
        'issue-12',
        feeder(checkout, 12).sha,
        {
          comments: [
            {
              id: 700,
              kind: 'comment',
              author: 'thekevinbot',
              body: 'Only flaky specs failed.\n\n<!-- tf:agent-comment -->',
              url: `https://github.com/${repo}/pull/12#issuecomment-700`,
              createdAt: '2026-12-01T12:00:00Z',
            },
          ],
        },
      ),
      'runs/7.json': failedRun(7, 'train', sha),
    });
    await until(() => startsOf(loop, 12).length > 0);
    expect(startsOf(loop, 12)).toHaveLength(1);
  });

  /**
   * Main moves after the tick that named #12, as another train lands. Its agent's task must still carry the failed run,
   * or the agent has nothing to fix and the pull request rides again with the failure in it (#2211).
   */
  test('Its task carries the failed run though main moved after it was named', async () => {
    const checkout = await trainCheckout(repo, [12]);
    pushHeads(checkout.cwd, checkout.heads);
    const sha = pushTrain(
      checkout.cwd,
      checkout.main,
      checkout.heads,
      'split-40-a',
    );
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { number: 41, head: 'split-40-a', sha },
      ]),
      'runs/9.json': failedRun(9, 'split-40-a', sha),
    });
    await until(() => startsOf(loop, 12).length > 0);
    pushCommit(checkout.cwd, checkout.main, 'refs/heads/main', 'later.txt');
    expect(await task(checkout, loop, 12)).toContain(
      `https://github.com/${repo}/actions/runs/9`,
    );
  });

  /**
   * Fix train split-40-b of #12 alone failed, then main moved before tf's next tick. #12 is still the culprit and its
   * agent starts with the run; the fix train is not rebuilt and tested again (#2231, #1961).
   */
  test('It starts with the failed run of a one-member fix train that main moved past', async () => {
    const checkout = await trainCheckout(repo, [12]);
    pushHeads(checkout.cwd, checkout.heads);
    const sha = pushTrain(
      checkout.cwd,
      checkout.main,
      checkout.heads,
      'split-40-b',
    );
    const main = pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'later.txt',
    );
    const now = { ...checkout, main };
    const loop = await startTrain(now, {
      ...trainStore(now, [
        feeder(now, 12),
        { number: 41, head: 'split-40-b', sha },
      ]),
      'runs/9.json': failedRun(9, 'split-40-b', sha),
    });
    await until(() => startsOf(loop, 12).length > 0);
    expect(startsOf(loop, 12)).toHaveLength(1);
    expect(await task(now, loop, 12)).toContain(
      `https://github.com/${repo}/actions/runs/9`,
    );
  });
});

/** Train #40 of #12 and #15 failed and split; the halves came back mixed. */
describe('A split train whose halves came back mixed', () => {
  const start = async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    pushHeads(checkout.cwd, checkout.heads);
    const { cwd, main, heads } = checkout;
    const passing = pushTrain(
      cwd,
      main,
      new Map([[12, heads.get(12) ?? '']]),
      'split-40-a',
    );
    const failing = pushTrain(
      cwd,
      main,
      new Map([[15, heads.get(15) ?? '']]),
      'split-40-b',
    );
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: 41, head: 'split-40-a', sha: passing },
        { number: 42, head: 'split-40-b', sha: failing },
      ]),
      'runs/8.json': trainRun(repo, 8, 'split-40-a', passing, {
        updatedAt: new Date().toISOString(),
      }),
      'runs/9.json': failedRun(9, 'split-40-b', failing),
    });
    await until(() => startsOf(loop, 15).length > 0, 10_000);
    return { checkout, loop, passing, failing };
  };
  let at: Awaited<ReturnType<typeof start>>;
  beforeEach(async () => {
    at = await start();
  }, 60_000);

  /**
   * #12's half passed and #15's failed. The passing half is left to land: tf doesn't rebuild it, test it again or close
   * it. #15, alone on the failed half, is the culprit, and only its agent starts, with its own half's run (#1805, #1856).
   */
  test('It leaves the passing half alone and starts only the failing half’s pull request with its run', async () => {
    const { checkout, loop, passing, failing } = at;
    const ticks = await trainTicks(loop.output, 0, 0);
    expect(await trainTicks(loop.output, ticks + 1, 800)).toBeGreaterThan(
      ticks,
    );
    expect(
      loop.starts().map(({ kind, number }) => `${kind} #${number}`),
    ).toEqual(['pr #15']);
    const prompt = await task(checkout, loop, 15);
    expect(prompt).toContain(`https://github.com/${repo}/actions/runs/9`);
    expect(prompt).not.toContain(`https://github.com/${repo}/actions/runs/8`);
    expect(checkout.branch('split-40-a')).toBe(passing);
    expect(checkout.branch('split-40-b')).toBe(failing);
    expect(checkout.branch('train')).toBe('');
    expect(await loop.pullWrites()).toEqual([]);
  });
});

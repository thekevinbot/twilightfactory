/**
 * A branch with no diff from main fixes nothing, so its pull request must not close the issue when it merges (#1436).
 * PR #1367 nearly closed an issue unfixed that way. Issue #12 and its pull request #40 sit in the sync's store, against a
 * bare origin on disk (#3396).
 */
import { describe, expect, test } from 'vitest';
import { commit, finished } from '../../../utils/delivery.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const refreshMs = 50;
warmTrain('acme/widgets', { merge: 'main', refreshMs });

type World = Awaited<ReturnType<ReturnType<typeof finished>>>;

// Whether any pull request body tf wrote says `Fixes #12`, or tf closed the issue itself.
const closesIssue = async ({ opened, edited, closed }: World) =>
  [...(await opened()), ...(await edited())].some(({ body }) =>
    /\bFixes #12\b/.test(String(body)),
  ) || (await closed()).some(({ state }) => state === 'closed');

// The agent's work, pushed, then undone by a later commit. Returns the pushed head.
const emptied = (dir: string) => {
  commit(
    dir,
    'a.txt',
    'a\n',
    'Fix the thing',
    'The thing now returns early on empty input.',
  );
  git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
  const pushed = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'revert', '--no-edit', 'HEAD');
  return pushed;
};

// What tf did once it rewrote the open pull request's body: the remote branch's head, the new body, and whether it closed the issue.
const rewritten = async (world: World) => {
  await until(async () => (await world.edited()).length > 0);
  return {
    remote: git(world.origin, 'rev-parse', 'issue-12'),
    body: (await world.edited())[0]?.body,
    closes: await closesIssue(world),
  };
};

// `emptied`, with its pushed head open as pull request #40.
const emptiedAndOpen = () => {
  let pushed = '';
  return {
    commits: (dir: string) => {
      pushed = emptied(dir);
    },
    open: () => pushed,
  };
};

/** An agent that finds nothing to change may still commit an empty note. */
describe('An agent whose only commit is empty', () => {
  const finishedAgent = finished({
    refreshMs,
    commits: dir => {
      git(
        dir,
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'Note that nothing needed fixing',
      );
    },
  });

  /** That branch must not get a pull request saying `Fixes #12`. */
  test('opens a pull request that leaves the issue open', async () => {
    const world = await finishedAgent();
    expect(await until(async () => (await world.opened()).length > 0)).toBe(
      true,
    );
    expect((await world.opened())[0]?.body).toContain('Refs #12');
    expect(await closesIssue(world)).toBe(false);
  });
});

/** An agent can revert its own pushed work, which leaves its open pull request with no diff from main. */
describe('An issue agent that reverted its pushed work', () => {
  const finishedAgent = finished({ ...emptiedAndOpen(), refreshMs });

  /** Once the branch is empty again, the open pull request's body loses its `Fixes` line. */
  test("has `Fixes` dropped from its open pull request's body", async () => {
    const world = await finishedAgent();
    expect(await rewritten(world)).toEqual({
      remote: world.head,
      body: expect.stringContaining('Refs #12'),
      closes: false,
    });
  });
});

/** The pull request's own agent also rewrites the body of an issue's pull request. */
describe("A pull request's agent that reverted the branch's work", () => {
  const finishedAgent = finished({
    agent: 'pull',
    ...emptiedAndOpen(),
    refreshMs,
  });

  /** So the same holds when it is the one that empties the branch. */
  test('has `Fixes` dropped from the body, and it stays dropped', async () => {
    const world = await finishedAgent();
    expect(await rewritten(world)).toEqual({
      remote: world.head,
      body: expect.stringContaining('Refs #12'),
      closes: false,
    });
    expect(await world.ticks(2)).toBe(true);
    expect(await closesIssue(world)).toBe(false);
  });
});

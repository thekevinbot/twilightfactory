/**
 * What tf does with an agent that finished without a commit. An issue's agent never comments (#1463): one that is blocked
 * names what blocks it, and tf links that on GitHub. A pull request's agent may answer in a comment, which tf posts, as
 * agents never call GitHub. Each spec runs `tf run` on a repo whose agent just finished, with its issue #12 and pull
 * request #40 in the sync's store (#3396).
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  commit,
  type Finished,
  finished,
  issue12,
} from '../../../utils/delivery.ts';
import { FILED, issueIdOf } from '../../../utils/github-issues.ts';
import { given } from '../../../utils/given.ts';
import { seedStore } from '../../../utils/store.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const refreshMs = 50;
warmTrain('acme/widgets', { merge: 'main', refreshMs });

type World = Awaited<ReturnType<ReturnType<typeof finished>>>;

const startedAgain = ({ loop }: World) => loop.starts().length > 0;

// An issue's agent with no commits, which left these files beside its state file.
const left = (files: Record<string, string>, more: Partial<Finished> = {}) =>
  finished({
    refreshMs,
    commits: () => undefined,
    before: ({ cwd }) => {
      for (const [name, text] of Object.entries(files)) {
        writeFileSync(path.join(cwd, '.worktrees/issue-12/.state', name), text);
      }
    },
    ...more,
  });

// The same from the agent of pull request #40, whose one commit is pushed.
const pullLeft = (files: Record<string, string>) =>
  left(files, {
    agent: 'pull',
    commits: dir => {
      commit(dir, 'a.txt', 'a\n', 'Fix the thing');
      git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
    },
    open: dir => git(dir, 'rev-parse', 'HEAD'),
  });

/** It names the open issues it waits on, one `#N` a line (#1758). */
describe("An issue's agent that says which issues block it", () => {
  const finishedAgent = left({ 'agent/blocked-by.md': '#20\n#21\n' });

  /** GitHub then shows what the issue waits on, and tf holds it while they are open. */
  test('has each linked as blocking its issue, which then waits', async () => {
    const world = await finishedAgent();
    expect(await until(async () => (await world.linked()).length === 2)).toBe(
      true,
    );
    expect(await world.ticks(2)).toBe(true);
    expect(await world.linked()).toEqual([
      { issue_id: issueIdOf(20) },
      { issue_id: issueIdOf(21) },
    ]);
    expect(startedAgain(world)).toBe(false);
    expect(await world.filed()).toEqual([]);
    expect(await world.commented()).toEqual([]);
  });

  /** The first one still holds the issue. */
  describe('While one of them is open', () => {
    const waiting = given(async () => {
      const world = await finishedAgent();
      await until(async () => (await world.linked()).length === 2);
      await seedStore(world.cwd, {
        'issues/12.json': issue12(['claim'], { blockedBy: 1, blockers: [20] }),
      });
      return { world, looked: await world.ticks(2) };
    });

    /** Nobody has to claim it again. */
    test('is started again once they have closed', async () => {
      const { world, looked } = waiting();
      expect(looked).toBe(true);
      expect(startedAgain(world)).toBe(false);
      await seedStore(world.cwd, {
        'issues/12.json': issue12(['claim'], { blockedBy: 0, blockers: [20] }),
      });
      expect(await until(() => startedAgain(world))).toBe(true);
    });
  });
});

/** Nothing on GitHub names it yet, so the agent writes it as a title and a body (#1463). */
describe("An issue's agent blocked by something nobody has filed", () => {
  const finishedAgent = left({
    'agent/blocked-by.md':
      '# The API has no token scope\n\nNothing can read the runs.\n',
  });

  /** The issue then waits on the new one, as on any other. */
  test('has it filed, and its issue linked to it', async () => {
    const world = await finishedAgent();
    expect(await until(async () => (await world.linked()).length > 0)).toBe(
      true,
    );
    expect(await world.filed()).toEqual([
      {
        title: 'The API has no token scope',
        body: 'Nothing can read the runs.',
      },
    ]);
    expect(await world.linked()).toEqual([{ issue_id: FILED }]);
  });
});

/** An issue never rests: with nothing to change, its agent commits a review file that says why (#1463). */
describe("An issue's agent that finished with nothing", () => {
  const finishedAgent = left({ 'agent/comment.md': 'Nothing to change.\n' });

  /** Whatever it wrote stays off the issue. */
  test('is started again, and nothing is posted', async () => {
    const world = await finishedAgent();
    expect(await until(() => startedAgain(world))).toBe(true);
    expect(await world.commented()).toEqual([]);
    expect(await world.linked()).toEqual([]);
  });
});

/** With nothing to change, it answers whoever asked. */
describe("A pull request's agent that finished with a comment and no commit", () => {
  const finishedAgent = pullLeft({
    'pr/comment.md': 'The check already covers this.\n',
  });

  /** Once, though tf looks at the finished agent on every tick. */
  test('has its comment posted on the pull request, once', async () => {
    const world = await finishedAgent();
    expect(await until(async () => (await world.commented()).length > 0)).toBe(
      true,
    );
    expect(await world.ticks(2)).toBe(true);
    expect(await world.commented()).toEqual([
      { body: expect.stringMatching(/^The check already covers this\.\n/) },
    ]);
    expect(startedAgain(world)).toBe(false);
  });
});

/** It ended without a word, and whoever commented still waits for an answer. */
describe("A pull request's agent that finished with nothing", () => {
  const finishedAgent = pullLeft({});

  /** The comment says so. */
  test('has the pull request told so', async () => {
    const world = await finishedAgent();
    expect(await until(async () => (await world.commented()).length > 0)).toBe(
      true,
    );
    expect(await world.commented()).toEqual([
      {
        body: expect.stringContaining(
          'The agent finished with no commits and nothing to say.',
        ),
      },
    ]);
  });
});

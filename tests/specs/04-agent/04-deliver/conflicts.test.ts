/**
 * What tf does when a pull request agent's commits conflict with commits someone else pushed to its branch (#1040, #1042,
 * #1463): it starts the agent again, and after six tries stops. Pull request #40 from issue-12 sits open in the sync's
 * store, its agent done in the worktree, against a bare origin on disk (#3396).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { commit, WAIT_MS } from '../../../utils/delivery.ts';
import {
  BRANCH,
  PUSH_REFRESH_MS,
  pushedOnce,
  starts,
  stateOf,
  theirs,
} from '../../../utils/push.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

warmTrain('acme/widgets', { merge: 'main', refreshMs: PUSH_REFRESH_MS });

// The agent's next commit edits the line someone else changed on the remote branch.
const conflicting = (tries: number) => {
  let their = '';
  const deliver = pushedOnce(
    dir => {
      commit(dir, 'tab.ts', 'mine\n', 'My change');
    },
    {
      state: { tries },
      before: ({ cwd, origin }) => {
        their = theirs(cwd, origin, 'tab.ts', 'theirs\n');
      },
    },
    'Keep a tab picked',
  );
  return async () => ({ ...(await deliver()), their });
};

/** A pull request's agent that finished with commits tf cannot merge with the remote branch's. */
describe("A pull request agent's push that conflicts", () => {
  /** The first time an agent's commits conflict. */
  describe('on its first try', () => {
    const deliver = conflicting(1);

    /**
     * A rejected push whose merge of the remote branch conflicted retried every tick, forever (#1040). tf aborts the merge,
     * so the worktree is clean, and starts the agent again to redo its work on top of the remote branch. Their commit stays
     * the remote branch's head.
     */
    test('starts the agent again on a clean worktree', async () => {
      const { origin, dir, their, loop, stateFile } = await deliver();
      const mine = git(dir, 'rev-parse', 'HEAD');
      expect(await until(() => starts(loop.output()) === 1, WAIT_MS)).toBe(
        true,
      );
      // The push set the try count back to not-started at 1, and the start counted the second try.
      expect(stateOf(stateFile)).toMatchObject({ state: 'working', tries: 2 });
      expect(
        existsSync(
          path.join(git(dir, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'),
        ),
      ).toBe(false);
      expect(git(dir, 'rev-parse', 'HEAD')).toBe(mine);
      expect(git(origin, 'rev-parse', BRANCH)).toBe(their);
    });
  });

  /** The agent has been started three times and its commits still conflict. */
  describe('on its third try', () => {
    const deliver = conflicting(3);

    /**
     * An agent that couldn't resolve a conflict was restarted with no cap (#1042). After three tries tf resets the worktree
     * to the remote branch, dropping the commits that keep conflicting, and starts the agent from there. Nothing is posted.
     */
    test('resets the worktree to the remote branch and starts the agent again', async () => {
      const { origin, dir, their, loop, stateFile, github } = await deliver();
      expect(await until(() => starts(loop.output()) === 1, WAIT_MS)).toBe(
        true,
      );
      expect(stateOf(stateFile)).toMatchObject({ state: 'working', tries: 4 });
      expect(git(dir, 'rev-parse', 'HEAD')).toBe(their);
      expect(git(origin, 'rev-parse', BRANCH)).toBe(their);
      expect(await github.writes()).not.toContainEqual(
        expect.stringMatching(/\/issues\/40\/comments$/),
      );
    });
  });

  /** Three more tries from the remote branch's own head conflicted too. */
  describe('on its sixth try', () => {
    const deliver = conflicting(6);

    /**
     * At six tries tf resets the worktree and gives up on the agent, without a comment or a label. A stuck agent ends
     * quietly instead of pinging Kevin (#1042, #1463).
     */
    test('resets the worktree and stops starting the agent, without asking Kevin', async () => {
      const { origin, dir, their, loop, stateFile, github, ticks } =
        await deliver();
      expect(
        await until(() => stateOf(stateFile)?.finished === true, WAIT_MS),
      ).toBe(true);
      expect(stateOf(stateFile)).toEqual({
        state: 'complete',
        tries: 6,
        finished: true,
      });
      expect(git(dir, 'rev-parse', 'HEAD')).toBe(their);
      expect(git(origin, 'rev-parse', BRANCH)).toBe(their);
      expect(await ticks(2)).toBe(true);
      expect(starts(loop.output())).toBe(0);
      expect(await github.writes()).not.toContainEqual(
        expect.stringMatching(/\/issues\/40\/(?:comments|labels)$/),
      );
    });
  });
});

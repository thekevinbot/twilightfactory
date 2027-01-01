/**
 * How tf pushes a pull request agent's commits when the remote branch moved or refuses the push (#1038, #1271, #1534,
 * #1536); conflicts.test.ts has the merges that conflict. No commit is lost and nobody else's work is force-pushed over.
 * Pull request #40 from issue-12 sits open in the sync's store, its agent done in the worktree, against a bare origin on
 * disk (#3396).
 */
import { execFile } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { commit } from '../../../utils/delivery.ts';
import {
  BRANCH,
  beforeStart,
  looked,
  lookedAgain,
  pushedOnce,
  starts,
  stateOf,
  theirs,
} from '../../../utils/push.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const hook = (cwd: string, script: string) => {
  const file = path.join(cwd, '.git', 'hooks', 'pre-push');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
};

const subjects = (origin: string) => git(origin, 'log', '--format=%s', BRANCH);

/** A pull request's agent that finished with commits, and the push that delivers them. */
describe("A pull request agent's push", () => {
  /** The agent amended the commit it had pushed, and made another. */
  describe('after it rewrote a pushed commit', () => {
    const deliver = pushedOnce(worktree => {
      git(worktree, 'commit', '-q', '--amend', '-m', 'Keep a tab picked');
      commit(worktree, 'fix.ts', 'the fix\n', 'Fix main');
    });

    /** An agent that amends a pushed commit diverges from its own remote branch. tf merges it in, so the new commit still lands (#1038). */
    test('lands its commits', async () => {
      const { origin, dir } = await deliver();
      expect(await until(() => subjects(origin).includes('Fix main'))).toBe(
        true,
      );
      expect(git(origin, 'rev-parse', BRANCH)).toBe(
        git(dir, 'rev-parse', 'HEAD'),
      );
    });
  });

  /** Their commit is on the remote branch, and the agent's worktree has not fetched it. */
  describe('to a branch someone else pushed to', () => {
    const deliver = pushedOnce(
      worktree => {
        commit(worktree, 'fix.ts', 'the fix\n', 'Fix main');
      },
      {
        before: made => {
          theirs(made.cwd, made.origin, 'other.ts', 'theirs\n');
        },
      },
    );

    /** Someone else's push to the branch survives tf's delivery: tf merges it in and never force-pushes over it (#1038). */
    test('lands its commits and keeps theirs', async () => {
      const { origin } = await deliver();
      expect(await until(() => subjects(origin).includes('Fix main'))).toBe(
        true,
      );
      expect(subjects(origin)).toContain('Their change');
    });
  });

  /** A pre-push hook in the checkout refuses every push and says why. */
  describe('that a hook refuses', () => {
    const deliver = pushedOnce(
      worktree => {
        commit(worktree, 'tab.ts', 'mine\n', 'My change');
      },
      {
        before: made => {
          hook(made.cwd, 'echo "lint: tab.ts is unformatted" >&2\nexit 1');
        },
      },
    );

    /**
     * A push refused for any reason but a conflict, such as a pre-push hook, failed on every tick and never told the agent
     * (#1271). tf now starts the agent again, and its task carries the hook's output so it can fix what was rejected. It
     * does so in the look that had the push refused, as the next one can be a minute away (#3396).
     */
    test("starts the agent again with the refusal's reason in its task", async () => {
      const { cwd, loop, stateFile } = await deliver();
      expect(await until(() => starts(loop.output()) === 1)).toBe(true);
      expect(beforeStart(loop.output())).not.toContain(looked(40));
      expect(stateOf(stateFile)).toMatchObject({ state: 'working', tries: 2 });
      const { stdout } = await promisify(execFile)(
        'tf',
        ['prompt', 'pr', '40'],
        {
          cwd,
          env: { ...process.env, ...loop.env },
        },
      );
      expect(stdout).toContain('lint: tab.ts is unformatted');
    });
  });

  /** A pre-push hook pushes the same commit first, then refuses tf's push. */
  describe('that is refused after its commit already landed', () => {
    const deliver = pushedOnce(
      worktree => {
        commit(worktree, 'tab.ts', 'mine\n', 'My change');
      },
      {
        // Another push of the same commit lands first, so this one's expected remote value is stale.
        before: made => {
          hook(
            made.cwd,
            `git push -q --no-verify origin HEAD:refs/heads/${BRANCH} >/dev/null 2>&1\necho "cannot lock ref: is at the commit but expected an older one" >&2\nexit 1`,
          );
        },
      },
    );

    /**
     * tf's push was refused on a stale expected remote value, though origin already held the commit it pushed (#1534). The
     * agent tf started found nothing to do. Now that push counts as delivered and starts no agent.
     */
    test('is delivered and starts no agent', async () => {
      const world = await deliver();
      const { origin, dir, head, loop, stateFile } = world;
      expect(await until(() => !existsSync(stateFile))).toBe(true);
      expect(git(origin, 'rev-parse', BRANCH)).toBe(head);
      expect(await lookedAgain(world)).toBe(true);
      expect(starts(loop.output())).toBe(0);
      expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    });
  });

  /** The bare origin is gone from disk, and the agent is on its third try. */
  describe('that never reaches the remote', () => {
    const deliver = pushedOnce(
      worktree => {
        commit(worktree, 'tab.ts', 'mine\n', 'My change');
      },
      {
        refreshMs: 100,
        state: { tries: 3 },
        // Gone, but at the same URL, so tf still reads its repo from the remote.
        before: ({ origin }) => {
          renameSync(origin, `${origin}.gone`);
        },
      },
    );

    /**
     * A push that never reached the remote is not a refusal (#1536). Taken for one, the agent would start again and, after
     * three tries, have its worktree reset. tf fails the tick instead and changes nothing.
     */
    test("keeps the agent's commits and its try count", async () => {
      const { dir, head, loop, stateFile, ticks } = await deliver();
      const state = readFileSync(stateFile, 'utf8');
      expect(await ticks(3)).toBe(true);
      expect(readFileSync(stateFile, 'utf8')).toBe(state);
      expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
      expect(starts(loop.output())).toBe(0);
    });
  });
});

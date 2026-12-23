/**
 * How tf pushes a pull request agent's commits when the remote branch moved, conflicts, or refuses the push (#1038,
 * #1040, #1042, #1271, #1534, #1536). No commit is lost and nobody else's work is force-pushed over. Pull request #40
 * from issue-12 sits open in the sync's store, its agent done in the worktree, against a bare origin on disk (#3396).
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
import {
  commit,
  type Finished,
  finished,
  until,
  WAIT_MS,
} from '../../../utils/delivery.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';

warmTrain('acme/widgets', { merge: 'main' });

const BRANCH = 'issue-12';

// The agent's first commit, pushed, with pull request #40 open on it, then `next` on top.
const pushedOnce = (
  next: (dir: string) => void,
  options: Omit<Finished, 'commits' | 'open' | 'agent'> = {},
  message = 'Keep a tab picked while the issue loads',
) => {
  let pushed = '';
  return finished({
    ...options,
    agent: 'pull',
    commits: dir => {
      pushed = commit(dir, 'tab.ts', 'keep the tab\n', message);
      git(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
      next(dir);
    },
    open: () => pushed,
  });
};

// Someone else's commit on the remote branch, which the agent's worktree hasn't fetched.
const theirs = (cwd: string, origin: string, file: string, text: string) => {
  const other = path.join(path.dirname(cwd), 'other');
  git(path.dirname(cwd), 'clone', '-q', '-b', BRANCH, origin, other);
  const sha = commit(other, file, text, 'Their change');
  git(other, 'push', '-q', 'origin', BRANCH);
  return sha;
};

const hook = (cwd: string, script: string) => {
  const file = path.join(cwd, '.git', 'hooks', 'pre-push');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
};

const subjects = (origin: string) => git(origin, 'log', '--format=%s', BRANCH);

const stateOf = (file: string) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;

const starts = (output: string) =>
  [...output.matchAll(/^agent: start (?<request>.*)$/gm)].filter(
    ([, request]) => JSON.parse(request ?? '{}').number === 40,
  ).length;

// The agent's next commit edits the line someone else changed on the remote branch.
const conflicting = async (tries: number, refreshMs?: number) => {
  let their = '';
  const world = await pushedOnce(
    dir => {
      commit(dir, 'tab.ts', 'mine\n', 'My change');
    },
    {
      state: { tries },
      before: ({ cwd, origin }) => {
        their = theirs(cwd, origin, 'tab.ts', 'theirs\n');
      },
      ...(refreshMs ? { refreshMs } : {}),
    },
    'Keep a tab picked',
  );
  return { ...world, their };
};

/** A pull request's agent that finished with commits, and the push that delivers them. */
describe("A pull request agent's push", () => {
  /** An agent that amends a pushed commit diverges from its own remote branch. tf merges it in, so the new commit still lands (#1038). */
  test('lands its commits after it rewrote a pushed commit', async () => {
    const { origin, dir } = await pushedOnce(worktree => {
      git(worktree, 'commit', '-q', '--amend', '-m', 'Keep a tab picked');
      commit(worktree, 'fix.ts', 'the fix\n', 'Fix main');
    });
    expect(
      await until(() => subjects(origin).includes('Fix main'), WAIT_MS),
    ).toBe(true);
    expect(git(origin, 'rev-parse', BRANCH)).toBe(
      git(dir, 'rev-parse', 'HEAD'),
    );
  });

  /** Someone else's push to the branch survives tf's delivery: tf merges it in and never force-pushes over it (#1038). */
  test('keeps commits others pushed to its branch', async () => {
    const { origin } = await pushedOnce(
      worktree => {
        commit(worktree, 'fix.ts', 'the fix\n', 'Fix main');
      },
      {
        before: made => {
          theirs(made.cwd, made.origin, 'other.ts', 'theirs\n');
        },
      },
    );
    expect(
      await until(() => subjects(origin).includes('Fix main'), WAIT_MS),
    ).toBe(true);
    expect(subjects(origin)).toContain('Their change');
  });

  /**
   * A rejected push whose merge of the remote branch conflicted retried every tick, forever (#1040). tf aborts the merge,
   * so the worktree is clean, and starts the agent again to redo its work on top of the remote branch. Their commit stays
   * the remote branch's head.
   */
  test('whose merge of the remote branch conflicts starts the agent again on a clean worktree', async () => {
    const { origin, dir, their, loop, stateFile } = await conflicting(1);
    const mine = git(dir, 'rev-parse', 'HEAD');
    expect(await until(() => starts(loop.output()) === 1, WAIT_MS)).toBe(true);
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

  /**
   * An agent that couldn't resolve a conflict was restarted with no cap (#1042). After three tries tf resets the worktree
   * to the remote branch, dropping the commits that keep conflicting, and starts the agent from there. Nothing is posted.
   */
  test('that conflicts on a third try resets the worktree to the remote branch and starts the agent again', async () => {
    const { origin, dir, their, loop, stateFile, github } =
      await conflicting(3);
    expect(await until(() => starts(loop.output()) === 1, WAIT_MS)).toBe(true);
    expect(stateOf(stateFile)).toMatchObject({ state: 'working', tries: 4 });
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(their);
    expect(git(origin, 'rev-parse', BRANCH)).toBe(their);
    expect(await github.writes()).not.toContainEqual(
      expect.stringMatching(/\/issues\/40\/comments$/),
    );
  });

  /**
   * At six tries tf resets the worktree and gives up on the agent, without a comment or a label. A stuck agent ends
   * quietly instead of pinging Kevin (#1042, #1463).
   */
  test('that conflicts on a sixth try resets the worktree and stops starting the agent, without asking Kevin', async () => {
    const { origin, dir, their, loop, stateFile, github, ticks } =
      await conflicting(6, 100);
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

  /**
   * A push refused for any reason but a conflict, such as a pre-push hook, failed on every tick and never told the agent
   * (#1271). tf now starts the agent again, and its task carries the hook's output so it can fix what was rejected.
   */
  test("that is refused starts the agent again with the refusal's reason in its task", async () => {
    const { cwd, loop, stateFile } = await pushedOnce(
      worktree => {
        commit(worktree, 'tab.ts', 'mine\n', 'My change');
      },
      {
        before: made => {
          hook(made.cwd, 'echo "lint: tab.ts is unformatted" >&2\nexit 1');
        },
      },
    );
    expect(await until(() => starts(loop.output()) === 1, WAIT_MS)).toBe(true);
    expect(stateOf(stateFile)).toMatchObject({ state: 'working', tries: 2 });
    const { stdout } = await promisify(execFile)('tf', ['prompt', 'pr', '40'], {
      cwd,
      env: { ...process.env, ...loop.env },
    });
    expect(stdout).toContain('lint: tab.ts is unformatted');
  });

  /**
   * tf's push was refused on a stale expected remote value, though origin already held the commit it pushed (#1534). The
   * agent tf started found nothing to do. Now that push counts as delivered and starts no agent.
   */
  test('that is refused after its commit already landed is delivered and starts no agent', async () => {
    const { origin, dir, head, loop, stateFile, ticks } = await pushedOnce(
      worktree => {
        commit(worktree, 'tab.ts', 'mine\n', 'My change');
      },
      {
        refreshMs: 100,
        // Another push of the same commit lands first, so this one's expected remote value is stale.
        before: made => {
          hook(
            made.cwd,
            `git push -q --no-verify origin HEAD:refs/heads/${BRANCH} >/dev/null 2>&1\necho "cannot lock ref: is at the commit but expected an older one" >&2\nexit 1`,
          );
        },
      },
    );
    expect(await until(() => !existsSync(stateFile), WAIT_MS)).toBe(true);
    expect(git(origin, 'rev-parse', BRANCH)).toBe(head);
    expect(await ticks(2)).toBe(true);
    expect(starts(loop.output())).toBe(0);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
  });

  /**
   * A push that never reached the remote is not a refusal (#1536). Taken for one, the agent would start again and, after
   * three tries, have its worktree reset. tf fails the tick instead and changes nothing.
   */
  test("that never reaches the remote keeps the agent's commits and its try count", async () => {
    const { dir, head, loop, stateFile, ticks } = await pushedOnce(
      worktree => {
        commit(worktree, 'tab.ts', 'mine\n', 'My change');
      },
      {
        state: { tries: 3 },
        refreshMs: 100,
        // Gone, but at the same URL, so tf still reads its repo from the remote.
        before: ({ origin }) => {
          renameSync(origin, `${origin}.gone`);
        },
      },
    );
    const state = readFileSync(stateFile, 'utf8');
    expect(await ticks(3)).toBe(true);
    expect(readFileSync(stateFile, 'utf8')).toBe(state);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(starts(loop.output())).toBe(0);
  });
});

/**
 * Once a pull request closes, tf removes its worktree and branch, so `.worktrees/` holds only work in progress. It
 * keeps any whose removal would lose work or break something still running, and prints why. Each test is one look over
 * many worktrees, one per reason. tf learns what closed from the sync's store (#3396).
 */
import { spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { looked } from '../../../utils/push.ts';
import { seedStore } from '../../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import {
  git,
  land,
  pushCommit,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { whenDone } from '../../../utils/when-done.ts';
import {
  agentState,
  closedPull,
  left,
  mergedWorktree,
  notices,
  pushedWorktree,
  trackMain,
} from '../../../utils/worktrees.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';

// Git builds the worktrees in the hooks, with tf waiting beside them for its first sync, so a test's second goes to tf.
const HOOK_MS = 60_000;

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;
const tracked = () => {
  const made: { checkout?: Checkout } = {};
  beforeEach(async () => {
    made.checkout = await trainCheckout(repo, []);
    trackMain(made.checkout);
  }, HOOK_MS);
  return () => {
    if (!made.checkout) {
      throw new Error('no checkout yet');
    }
    return made.checkout;
  };
};

const SWEPT = /: (?:removed|kept) \.worktrees\//;

/** Worktrees nobody has touched for long enough, here a millisecond. */
describe('Worktrees whose work is over', () => {
  warmTrain(repo, { env: { TF_HUNG_MS: '1' } });
  const world = tracked();

  /** Three of them, each done with in its own way (#1422). */
  describe('that are merged, closed or in main', () => {
    beforeEach(() => {
      const checkout = world();
      mergedWorktree(checkout, 'merged');
      pushedWorktree(checkout, 'unmerged');
      mergedWorktree(checkout, 'old');
    }, HOOK_MS);

    /**
     * Gone: a merged one, one closed without merging whose commits are all pushed, and one with no pull request whose
     * pushed branch is in main.
     */
    test('tf removes each worktree and its branch', async () => {
      const checkout = world();
      const { output } = await startTrain(checkout, {
        ...trainStore(checkout, []),
        ...closedPull(checkout, 41, 'unmerged', false),
        ...closedPull(checkout, 44, 'merged'),
      });
      await until(() => notices(output(), SWEPT).length >= 3);
      expect(notices(output(), SWEPT)).toEqual([
        'notice: #41 closed: removed .worktrees/unmerged and branch unmerged',
        'notice: #44 merged: removed .worktrees/merged and branch merged',
        'notice: old merged into main: removed .worktrees/old and branch old',
      ]);
      expect(left(checkout.cwd)).toMatchObject({ folders: [], branches: [] });
    });
  });

  /** A removal cut short, a finished agent's worktree and a subagent's (#1422, #1654). */
  describe('that agents or tf left behind', () => {
    beforeEach(() => {
      const checkout = world();
      const { cwd } = checkout;
      const broken = mergedWorktree(checkout, 'broken');
      rmSync(path.join(broken, '.git'));
      writeFileSync(path.join(broken, 'leftover.txt'), 'left\n');
      agentState(mergedWorktree(checkout, 'finished'), 'agent/agent.json', {
        state: 'complete',
        tries: 1,
        pid: process.pid,
      });
      const parent = pushCommit(cwd, checkout.main, 'refs/heads/issue-12', 'p');
      const { head } = pushedWorktree(checkout, 'issue-12-a', parent);
      pushCommit(cwd, head, 'refs/heads/issue-12', 'more.txt');
      git(cwd, 'update-ref', '-d', 'refs/remotes/origin/issue-12-a');
      git(checkout.origin, 'update-ref', '-d', 'refs/heads/issue-12-a');
    }, HOOK_MS);

    /**
     * Gone: one that lost its `.git` in a removal cut short (#1422), one whose agent finished, and a subagent's, whose
     * parent merged its branch back before landing (#1654).
     */
    test('tf removes them and their branches too', async () => {
      const checkout = world();
      const { output } = await startTrain(checkout, {
        ...trainStore(checkout, []),
        ...closedPull(checkout, 45, 'broken'),
        ...closedPull(checkout, 46, 'finished'),
        ...closedPull(checkout, 50, 'issue-12'),
      });
      await until(() => notices(output(), SWEPT).length >= 3);
      expect(notices(output(), SWEPT)).toEqual([
        'notice: #45 merged: removed .worktrees/broken and branch broken',
        'notice: #46 merged: removed .worktrees/finished and branch finished',
        'notice: #50 merged: removed .worktrees/issue-12-a and branch issue-12-a',
      ]);
      expect(left(checkout.cwd)).toMatchObject({ folders: [], branches: [] });
    });
  });

  /** Five of them, each with its own reason to stay. */
  describe('that hold unsaved work or are in use', () => {
    let busy: ReturnType<typeof spawn>;
    beforeEach(() => {
      const checkout = world();
      const { cwd } = checkout;
      const { dir: unpushed } = pushedWorktree(checkout, 'unpushed');
      git(unpushed, 'commit', '-q', '--allow-empty', '-m', 'after close');
      busy = spawn('sleep', ['600'], {
        cwd: mergedWorktree(checkout, 'busy'),
      });
      whenDone(() => busy.kill());
      agentState(mergedWorktree(checkout, 'working'), 'agent/agent.json', {
        state: 'working',
        tries: 1,
        pid: process.pid,
      });
      const subagent = path.join(cwd, '.worktrees', 'issue-13-a');
      git(cwd, 'worktree', 'add', '-q', subagent, '-b', 'issue-13-a');
      git(subagent, 'commit', '-q', '--allow-empty', '-m', 'subagent');
      const locked = mergedWorktree(checkout, 'locked');
      git(cwd, 'worktree', 'lock', locked);
    }, HOOK_MS);

    /**
     * Kept, with the reason: a commit no remote has (#1518), a process running there, an issue's agent at work though
     * quiet (#906), a subagent's commits its parent never merged back (#1654), and one git refuses to remove, whose reason is
     * marked as git's (#852).
     */
    test('tf keeps one that would lose work or is still in use, and says why', async () => {
      const checkout = world();
      const { cwd } = checkout;
      const { output } = await startTrain(checkout, {
        ...trainStore(checkout, []),
        ...closedPull(checkout, 41, 'unpushed', false),
        ...closedPull(checkout, 43, 'busy'),
        ...closedPull(checkout, 47, 'working'),
        ...closedPull(checkout, 48, 'locked'),
        ...closedPull(checkout, 51, 'issue-13'),
      });
      await until(() => notices(output(), SWEPT).length >= 5);
      expect(notices(output(), SWEPT)).toEqual([
        'notice: #41 closed: kept .worktrees/unpushed: unpushed commits',
        `notice: #43 merged: kept .worktrees/busy: a process is running in it (pid ${busy.pid})`,
        'notice: #47 merged: kept .worktrees/working: its agent is working (.state/agent/agent.json)',
        expect.stringMatching(
          /^notice: #48 merged: kept \.worktrees\/locked: git failed: fatal: cannot remove a locked/,
        ),
        'notice: #51 merged: kept .worktrees/issue-13-a: unpushed commits',
      ]);
      const all = ['busy', 'issue-13-a', 'locked', 'unpushed', 'working'];
      expect(left(cwd)).toMatchObject({ folders: all, branches: all });
    });
  });

  /** One merged worktree among four nobody is done with. */
  describe('beside work in progress', () => {
    let parent = '';
    beforeEach(() => {
      const checkout = world();
      const { cwd, main } = checkout;
      const fresh = (branch: string) =>
        git(cwd, 'worktree', 'add', '-q', `.worktrees/${branch}`, '-b', branch);
      fresh('fresh');
      fresh('issue-18');
      pushCommit(cwd, main, 'refs/heads/issue-18', 'theirs.txt');
      parent = pushCommit(cwd, main, 'refs/heads/issue-12', 'parent.txt');
      pushedWorktree(checkout, 'issue-12-a', parent);
      agentState(mergedWorktree(checkout, 'agent-qa'), 'scheduled/agent.json', {
        state: 'complete',
        tries: 1,
        due: '2026-12-07T05:00:00.000Z',
      });
      mergedWorktree(checkout, 'merged');
    }, HOOK_MS);

    /**
     * Left alone without a word, while tf removes a merged one beside them: a new worktree never pushed, one whose branch
     * someone else pushed work to (#2010), a subagent's while its parent's pull request is open (#1654), and a scheduled
     * agent's, whose files date its last run.
     */
    test('tf leaves work in progress and scheduled agents alone', async () => {
      const checkout = world();
      const { cwd } = checkout;
      const { output } = await startTrain(checkout, {
        ...trainStore(checkout, [
          {
            number: 50,
            head: 'issue-12',
            sha: parent,
            mergeable: 'CONFLICTING',
          },
        ]),
        ...closedPull(checkout, 44, 'merged'),
        ...closedPull(checkout, 45, 'agent-qa'),
      });
      await until(() => notices(output(), SWEPT).length > 0);
      expect(notices(output(), SWEPT)).toEqual([
        'notice: #44 merged: removed .worktrees/merged and branch merged',
      ]);
      const kept = ['agent-qa', 'fresh', 'issue-12-a', 'issue-18'];
      expect(left(cwd).folders).toEqual(expect.arrayContaining(kept));
      expect(left(cwd).branches).toEqual(expect.arrayContaining(kept));
    });
  });

  /** A merged worktree, and one whose branch has an old closed pull request and a new open one. */
  describe('while tf first reads GitHub', () => {
    let head = '';
    beforeEach(async () => {
      const checkout = world();
      ({ head } = pushedWorktree(checkout, 'reopened'));
      mergedWorktree(checkout, 'merged');
      await startTrain(checkout, {
        ...trainStore(checkout, []),
        ...closedPull(checkout, 40, 'reopened', false),
        ...closedPull(checkout, 44, 'merged'),
        'sync.json': { syncedAt: null },
      });
    }, HOOK_MS);

    /**
     * tf's first copy of GitHub arrives a file at a time. A branch's old closed pull request can be there before its open
     * one, so tf removes nothing until the copy is whole (#3396).
     */
    test('tf removes nothing until its first copy of GitHub is whole', async () => {
      const checkout = world();
      const { cwd } = checkout;
      await until(() => !left(cwd).exists('reopened'), 250);
      await seedStore(
        cwd,
        trainStore(checkout, [{ number: 52, head: 'reopened', sha: head }]),
      );
      await until(() => !left(cwd).exists('merged'));
      expect(left(cwd)).toMatchObject({
        folders: ['reopened'],
        branches: ['reopened'],
      });
    });
  });
});

/**
 * One worktree, pushed and not merged yet, whose pull request tf has seen open. The repository lands pull requests one by
 * one, so tf has nothing to do for this one but turn on auto-merge.
 */
describe('A worktree whose pull request is still open', () => {
  warmTrain(repo, { merge: 'main', env: { TF_HUNG_MS: '1' } });
  const world = tracked();
  let head = '';
  beforeEach(async () => {
    const checkout = world();
    ({ head } = pushedWorktree(checkout, 'merged'));
    const { output } = await startTrain(
      checkout,
      trainStore(checkout, [{ number: 44, head: 'merged', sha: head }]),
    );
    await until(() => output().includes(looked(44)));
  }, HOOK_MS);

  /** The merge itself starts the cleanup, with no wait for tf's next look (#670). */
  test('It goes at once when its pull request merges while tf runs', async () => {
    const checkout = world();
    const { cwd } = checkout;
    expect(left(cwd).exists('merged')).toBe(true);
    land(cwd, head, 'Merge merged');
    await seedStore(cwd, closedPull(checkout, 44, 'merged'));
    await until(() => !left(cwd).exists('merged'));
    expect(left(cwd)).toMatchObject({ folders: [], branches: [] });
  });
});

/** A subagent runs inside its parent's process, so between commands only its recent changes show it is there (#687). */
describe('A worktree that changed a moment ago', () => {
  warmTrain(repo, { env: { TF_HUNG_MS: '600000' } });
  const world = tracked();
  beforeEach(() => void mergedWorktree(world(), 'merged'), HOOK_MS);

  /** Its pull request merged, but tf waits until nothing has changed for the time it allows a quiet agent. */
  test('tf keeps it, as an agent may still be working in it', async () => {
    const checkout = world();
    const { output } = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...closedPull(checkout, 44, 'merged'),
    });
    await until(() => notices(output(), SWEPT).length > 0);
    expect(notices(output(), SWEPT)).toEqual([
      'notice: #44 merged: kept .worktrees/merged: it changed in the last 10 min, so an agent may still be working in it',
    ]);
    expect(left(checkout.cwd).exists('merged')).toBe(true);
  });
});

/**
 * Once a pull request closes, tf removes its worktree and branch, so `.worktrees/` holds only work in progress. It
 * keeps any whose removal would lose work or break something still running, and prints why. Each test is one look over
 * many worktrees, one per reason. tf learns what closed from the sync's store (#3396).
 */
import { spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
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

const repo = 'acme/widgets';
const WAIT_MS = 800;

const tracked = async () => {
  const checkout = await trainCheckout(repo, []);
  trackMain(checkout);
  return checkout;
};

const SWEPT = /: (?:removed|kept) \.worktrees\//;

/** Worktrees nobody has touched for long enough, here a millisecond. */
describe('Worktrees whose work is over', () => {
  warmTrain(repo, { env: { TF_HUNG_MS: '1' } });

  /**
   * Gone: a merged one, one closed without merging whose commits are all pushed, one with no pull request whose pushed
   * branch is in main, one that lost its `.git` in a removal cut short (#1422), one whose agent finished, and a
   * subagent's, whose parent merged its branch back before landing (#1654).
   */
  test('tf removes each worktree and its branch', async () => {
    const checkout = await tracked();
    const { cwd } = checkout;
    mergedWorktree(checkout, 'merged');
    pushedWorktree(checkout, 'unmerged');
    mergedWorktree(checkout, 'old');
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
    const { output } = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...closedPull(checkout, 41, 'unmerged', false),
      ...closedPull(checkout, 44, 'merged'),
      ...closedPull(checkout, 45, 'broken'),
      ...closedPull(checkout, 46, 'finished'),
      ...closedPull(checkout, 50, 'issue-12'),
    });
    await until(() => notices(output(), SWEPT).length >= 6, WAIT_MS);
    expect(notices(output(), SWEPT)).toEqual([
      'notice: #41 closed: removed .worktrees/unmerged and branch unmerged',
      'notice: #44 merged: removed .worktrees/merged and branch merged',
      'notice: #45 merged: removed .worktrees/broken and branch broken',
      'notice: #46 merged: removed .worktrees/finished and branch finished',
      'notice: #50 merged: removed .worktrees/issue-12-a and branch issue-12-a',
      'notice: old merged into main: removed .worktrees/old and branch old',
    ]);
    expect(left(cwd)).toMatchObject({ folders: [], branches: [] });
  });

  /**
   * Kept, with the reason: a commit no remote has (#1518), a process running there, an issue's agent at work though
   * quiet (#906), a subagent's commits its parent never merged back (#1654), and one git refuses to remove, whose reason is
   * marked as git's (#852).
   */
  test('tf keeps one that would lose work or is still in use, and says why', async () => {
    const checkout = await tracked();
    const { cwd } = checkout;
    const { dir: unpushed } = pushedWorktree(checkout, 'unpushed');
    git(unpushed, 'commit', '-q', '--allow-empty', '-m', 'after close');
    const busy = spawn('sleep', ['600'], {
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
    const { output } = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...closedPull(checkout, 41, 'unpushed', false),
      ...closedPull(checkout, 43, 'busy'),
      ...closedPull(checkout, 47, 'working'),
      ...closedPull(checkout, 48, 'locked'),
      ...closedPull(checkout, 51, 'issue-13'),
    });
    await until(() => notices(output(), SWEPT).length >= 5, WAIT_MS);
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

  /**
   * Left alone without a word, while tf removes a merged one beside them: a new worktree never pushed, one whose branch
   * someone else pushed work to (#2010), a subagent's while its parent's pull request is open (#1654), and a scheduled
   * agent's, whose files date its last run.
   */
  test('tf leaves work in progress and scheduled agents alone', async () => {
    const checkout = await tracked();
    const { cwd, main } = checkout;
    const fresh = (branch: string) =>
      git(cwd, 'worktree', 'add', '-q', `.worktrees/${branch}`, '-b', branch);
    fresh('fresh');
    fresh('issue-18');
    pushCommit(cwd, main, 'refs/heads/issue-18', 'theirs.txt');
    const parent = pushCommit(cwd, main, 'refs/heads/issue-12', 'parent.txt');
    pushedWorktree(checkout, 'issue-12-a', parent);
    agentState(mergedWorktree(checkout, 'agent-qa'), 'scheduled/agent.json', {
      state: 'complete',
      tries: 1,
      due: '2026-12-07T05:00:00.000Z',
    });
    mergedWorktree(checkout, 'merged');
    const { output } = await startTrain(checkout, {
      ...trainStore(checkout, [
        { number: 50, head: 'issue-12', sha: parent, mergeable: 'CONFLICTING' },
      ]),
      ...closedPull(checkout, 44, 'merged'),
      ...closedPull(checkout, 45, 'agent-qa'),
    });
    await until(() => notices(output(), SWEPT).length > 0, WAIT_MS);
    expect(notices(output(), SWEPT)).toEqual([
      'notice: #44 merged: removed .worktrees/merged and branch merged',
    ]);
    const kept = ['agent-qa', 'fresh', 'issue-12-a', 'issue-18'];
    expect(left(cwd).folders).toEqual(expect.arrayContaining(kept));
    expect(left(cwd).branches).toEqual(expect.arrayContaining(kept));
  });

  /**
   * tf's first copy of GitHub arrives a file at a time. A branch's old closed pull request can be there before its open
   * one, so tf removes nothing until the copy is whole (#3396).
   */
  test('tf removes nothing until its first copy of GitHub is whole', async () => {
    const checkout = await tracked();
    const { cwd } = checkout;
    const { head } = pushedWorktree(checkout, 'reopened');
    mergedWorktree(checkout, 'merged');
    await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...closedPull(checkout, 40, 'reopened', false),
      ...closedPull(checkout, 44, 'merged'),
      'sync.json': { syncedAt: null },
    });
    await until(() => !left(cwd).exists('reopened'), 250);
    await seedStore(
      cwd,
      trainStore(checkout, [{ number: 52, head: 'reopened', sha: head }]),
    );
    await until(() => !left(cwd).exists('merged'), 400);
    expect(left(cwd)).toMatchObject({
      folders: ['reopened'],
      branches: ['reopened'],
    });
  });

  /** The merge itself starts the cleanup, with no wait for tf's next look (#670). */
  test('A pull request that merges while tf runs loses its worktree at once', async () => {
    const checkout = await tracked();
    const { cwd } = checkout;
    const { head } = pushedWorktree(checkout, 'merged');
    const store = trainStore(checkout, [
      { number: 44, head: 'merged', sha: head, mergeable: 'CONFLICTING' },
    ]);
    await startTrain(checkout, store);
    expect(left(cwd).exists('merged')).toBe(true);
    land(cwd, head, 'Merge merged');
    await seedStore(cwd, closedPull(checkout, 44, 'merged'));
    await until(() => !left(cwd).exists('merged'), WAIT_MS);
    expect(left(cwd)).toMatchObject({ folders: [], branches: [] });
  });
});

/** A subagent runs inside its parent's process, so between commands only its recent changes show it is there (#687). */
describe('A worktree that changed a moment ago', () => {
  warmTrain(repo, { env: { TF_HUNG_MS: '600000' } });

  /** Its pull request merged, but tf waits until nothing has changed for the time it allows a quiet agent. */
  test('tf keeps it, as an agent may still be working in it', async () => {
    const checkout = await tracked();
    mergedWorktree(checkout, 'merged');
    const { output } = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...closedPull(checkout, 44, 'merged'),
    });
    await until(() => notices(output(), SWEPT).length > 0, WAIT_MS);
    expect(notices(output(), SWEPT)).toEqual([
      'notice: #44 merged: kept .worktrees/merged: it changed in the last 10 min, so an agent may still be working in it',
    ]);
    expect(left(checkout.cwd).exists('merged')).toBe(true);
  });
});

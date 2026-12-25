/**
 * tf checks a worktree for uncommitted changes before it removes it. A plain `git status` also rewrites the worktree's
 * index and holds git's lock on it meanwhile, so an agent's commit at that moment failed, as #1186's spec saw. The worktree is
 * a new branch pushed at main's commit, which tf takes for merged until its first commit (#2010).
 */
import { readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { given } from '../../../utils/given.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { timeLeft } from '../../../utils/until.ts';
import { newWorktree } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';
warmTrain(repo);

/** A worktree tf looks at while its agent may be using git in it. */
describe('A worktree with uncommitted changes', () => {
  const ready = given(async () => {
    const checkout = await trainCheckout(repo, []);
    const dir = newWorktree(checkout, 'spike');
    git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/spike');
    writeFileSync(path.join(dir, 'notes.txt'), 'work in progress\n');
    const old = new Date('2026-01-01T00:00:00Z');
    utimesSync(path.join(dir, '.twilightfactory.toml'), old, old);
    return checkout;
  });

  /**
   * The tracked file's new date makes git status want to rewrite the index. tf says why it keeps the worktree, so it has
   * looked, and the index is as it was.
   */
  test("tf keeps it, and its look leaves git's index alone", async () => {
    const checkout = ready();
    const index = () =>
      readFileSync(
        path.join(checkout.cwd, '.git/worktrees/spike/index'),
        'hex',
      );
    const before = index();
    const loop = await startTrain(checkout, trainStore(checkout, []));
    await vi.waitFor(
      () =>
        expect(loop.output()).toContain(
          'kept .worktrees/spike: uncommitted changes',
        ),
      { timeout: timeLeft(), interval: 10 },
    );
    expect(index()).toBe(before);
  });
});

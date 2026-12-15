/** 03-issue/04-cleanup, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import { existsSync } from 'node:fs';
import { expect } from 'vitest';
import { test } from 'vitest';
import { BRANCH } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { change } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { created } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { git } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { ISSUE_STATE } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { issueEntry } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { moreTicks } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { poll } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { readState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { remoteHead } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { sharedDelivery } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { worktree } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { writeState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { describe } from 'vitest';

/**
 * A closed issue's agent delivers nothing (#1497): its commits are never pushed and no pull request opens. tf stops an
 * agent still working on it and removes the worktree and branch, so `.worktrees/` doesn't fill with finished work.
 * Driven through `tf run` against a bare origin and fixture GitHub (#2370). The file's tests share one loop, reset
 * between them (#3677).
 */
describe('merging/delivery/closed-issue', () => {
  const { delivery, runLoop } = sharedDelivery();

  /** A finished agent's commits on an issue that closed before tf delivered them stay off the origin, and no pull request opens. */
  test("A closed issue's finished agent has its commits left undelivered and its worktree removed", async () => {
    const { origin, checkout, fixture } = await delivery({
      issue: issueEntry({ state: 'closed' }),
    });
    const dir = worktree(checkout);
    change(dir, 'fix.txt', 'fix\n', 'Fix the thing');
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    await expect.poll(() => existsSync(dir), poll).toBe(false);
    // tf deletes the branch just after it removes the worktree, so the directory can go a moment before the branch.
    await expect
      .poll(() => git(checkout, 'branch', '--list', BRANCH), poll)
      .toBe('');
    await moreTicks(loop.sent, 2);
    expect(remoteHead(origin, BRANCH)).toBe('');
    expect(created(loop.sent())).toEqual([]);
  }, 90_000);

  /** tf asks the mod to stop the agent and marks its state file stopped, so no tick starts it again; then the worktree goes. */
  test("A closed issue's working agent is stopped, delivers nothing, and its worktree is removed", async () => {
    const { origin, checkout, fixture } = await delivery({
      issue: issueEntry({ state: 'closed' }),
    });
    const dir = worktree(checkout);
    change(dir, 'fix.txt', 'fix\n', 'Fix the thing');
    writeState(dir, ISSUE_STATE, {
      state: 'working',
      tries: 1,
      pid: process.pid,
    });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(
        () =>
          readState(dir, ISSUE_STATE)?.state ??
          (existsSync(dir) ? 'working' : 'removed'),
        poll,
      )
      .not.toBe('working');
    expect(loop.output()).toMatch(/^agent: stop \{"name":"issue #12"\}$/m);
    await expect.poll(() => existsSync(dir), poll).toBe(false);
    await moreTicks(loop.sent, 2);
    expect(remoteHead(origin, BRANCH)).toBe('');
    expect(created(loop.sent())).toEqual([]);
    expect(loop.starts(12)).toBe(0);
  }, 90_000);
});

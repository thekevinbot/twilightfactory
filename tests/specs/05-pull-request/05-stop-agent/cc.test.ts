/** 05-pull-request/05-stop-agent, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { test } from 'vitest';
import { vi } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { BRANCH } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { change } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { git as git_2 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { moreTicks } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { poll } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { PR_STATE } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { readState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { remoteHead } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { sentTo } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { sharedDelivery } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { storePull } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { worktree } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { writeState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { describe } from 'vitest';

/**
 * Closing a pull request stops the agent working on it, since a closed pull request has no more work (#1836, #2377).
 * tf learns of the close from its local store of pull requests, not from a GitHub read on each tick (#3388).
 * The spec reads from `tf run`'s output which agents tf asks its mod to start and stop.
 */
describe('agent-lifecycle/agent-starts/pull-request-closed', () => {
  // `fix-widget` on origin, one commit past main, as a fetch would leave it: tf makes the pull request's worktree on it.
  const fetchedBranch = (cwd: string) => {
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
        { cwd, encoding: 'utf8' },
      ).trim();
    git(
      'update-ref',
      'refs/remotes/origin/fix-widget',
      git(
        'commit-tree',
        'origin/main^{tree}',
        '-p',
        'origin/main',
        '-m',
        'fix-widget',
      ),
    );
  };

  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  // tf's store copy of pull request #95, closed, as its loop writes it from GitHub's poll (#2694).
  const storeClosed = (cwd: string) => {
    const dir = path.join(cwd, '.twilightfactory', 'pull-requests');
    mkdirSync(dir, { recursive: true });
    const record = {
      number: 95,
      title: 'Fix the widget',
      body: 'The widget no longer breaks on empty input.',
      url: 'https://github.com/thekevinscott/twilightfactory/pull/95',
      author: 'thekevinbot',
      head: 'fix-widget',
      base: 'main',
      headSha: 'sha95',
      state: 'closed',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-03T00:00:00Z',
      mergedAt: null,
      mergeCommit: null,
      fixes: [],
      comments: [],
    };
    writeFileSync(
      path.join(dir, '95.json'),
      `${JSON.stringify(record, null, 2)}\n`,
    );
  };

  /**
   * Kevin's new comment on pull request #95 starts its agent. Then GitHub reports #95 closed and tf's store records it,
   * and tf stops that agent.
   */
  test.skip('Closing a pull request stops the agent working on it', async () => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    fetchedBranch(cwd);
    const { requests } = await runTf({
      fixture: 'agent-starts/commented-pr',
      log,
      cwd,
      env: { ...EVERY, GH_TOKEN: 'gho_pr_closed' },
    });
    const started = () => requests().filter(({ kind }) => kind !== 'stop');
    await vi.waitFor(
      () =>
        expect([...new Set(started().map(({ name }) => name))]).toEqual([
          'pr #95',
        ]),
      { timeout: 20_000, interval: 200 },
    );
    wiremockEnv('agent-starts/closed-pr', log);
    storeClosed(cwd);
    await vi.waitFor(
      () => expect(requests()).toContainEqual({ kind: 'stop', name: 'pr #95' }),
      { timeout: 20_000, interval: 200 },
    );
    const own = requests().filter(({ name }) => name === 'pr #95');
    expect(own.at(-1)?.kind).toBe('stop');
  }, 60_000);
});

/**
 * A push to a merged pull request's branch leaves it merged at its old head, so nobody would read those commits
 * (#1806). An agent's commits after the merge go to a pull request of their own into main instead (#1836, #1883, #1886,
 * #1894). tf learns of the merge from its local store of pull requests, not from GitHub (#3388). Driven through `tf
 * run` against a bare origin and fixture GitHub (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/delivery/merged-pull-request', () => {
  const { delivery, runLoop } = sharedDelivery();

  // Pull request #40 from issue-12 merged at its pushed head; the agent's worktree holds one more commit. Only tf's store
  // says it merged: GitHub's recent list is empty, so a tick that read it would never learn of the merge (#3388).
  const merged = async (state: object) => {
    const world = await delivery();
    const dir = worktree(world.checkout);
    const mergedHead = change(dir, 'fix.txt', 'fix\n', 'Fix the thing');
    git_2(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
    storePull(world.checkout, { sha: mergedHead, state: 'merged' });
    world.fixture.write('pulls/40.json', {
      number: 40,
      node_id: 'PR_40',
      draft: false,
      merged_at: '2026-12-01T00:00:00Z',
      head: { ref: BRANCH, sha: mergedHead },
    });
    const head = change(dir, 'after.txt', 'after\n', 'Edit after the merge');
    writeState(dir, PR_STATE, state);
    return { ...world, dir, mergedHead, head };
  };

  const followUps = (loop: Awaited<ReturnType<typeof runLoop>>) =>
    sentTo(loop.sent(), 'POST', '/pulls');

  /**
   * An agent that finished on its own after its pull request merged has its commits go to a new pull request into main,
   * named after the merged one and linking the issue. The merged branch is not pushed to (#1883, #1894).
   */
  test('An agent that finished after its pull request merged has its commits go to a new pull request into main', async () => {
    const { origin, fixture, mergedHead, head } = await merged({
      state: 'complete',
      tries: 1,
    });
    const loop = await runLoop(fixture.dir);
    await expect.poll(() => followUps(loop).length, poll).toBe(1);
    const [pull] = followUps(loop);
    expect(pull).toMatchObject({ base: 'main', title: 'Follow up #40' });
    expect(pull?.head).not.toBe(BRANCH);
    expect(String(pull?.body)).toContain('Edit after the merge');
    expect(String(pull?.body)).toContain('Refs #12');
    expect(remoteHead(origin, String(pull?.head))).toBe(head);
    expect(remoteHead(origin, BRANCH)).toBe(mergedHead);
    await moreTicks(loop.sent);
    expect(followUps(loop)).toHaveLength(1);
  }, 90_000);

  /**
   * A pull request that merged while its agent works has the agent stopped on the next tick, so it does no more work on a
   * merged branch (#1836). Its commits are kept and go to a new pull request into main (#1886). The closed pull request
   * comes from tf's local store of pull requests, with no GitHub read of pull requests by branch, so a merge made while tf
   * was down counts too (#1859, #3388).
   */
  test('A pull request that merged while its agent works has the agent stopped and its commits sent to a new pull request', async () => {
    const { origin, checkout, fixture, dir, mergedHead, head } = await merged({
      state: 'working',
      tries: 1,
      pid: process.pid,
    });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => readState(dir, PR_STATE)?.state, poll)
      .toBe('stopped');
    expect(loop.output()).toMatch(/^agent: stop \{"name":"pr #40"\}$/m);
    expect(git_2(checkout, 'rev-parse', 'refs/tf/undelivered/issue-12')).toBe(
      head,
    );
    await expect.poll(() => followUps(loop).length, poll).toBe(1);
    expect(followUps(loop)[0]).toMatchObject({
      base: 'main',
      title: 'Follow up #40',
    });
    expect(remoteHead(origin, BRANCH)).toBe(mergedHead);
    expect(loop.sent().filter(({ url }) => url.includes('head='))).toEqual([]);
  }, 90_000);
});

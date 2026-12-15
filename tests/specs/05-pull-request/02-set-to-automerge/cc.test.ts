/** 05-pull-request/02-set-to-automerge, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import { expect } from 'vitest';
import { expect as expectTerminal } from 'curtaincall-cli';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { startTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { vi } from 'vitest';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { loopLog } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { afterEach } from 'vitest';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

/** tf merging a pull request that GitHub reports as clean, where auto-merge can't be turned on. */
describe('merging/auto-merge/auto-merge-clean', () => {
  /**
   * GitHub refuses auto-merge on a pull request that can merge now, so tf merges it itself, as `gh pr merge --auto` does. No
   * auto-merge warning shows in the pane.
   */
  test('It merges a pull request that GitHub says is already clean, with no warning', async ({
    terminal,
  }) => {
    const requests = await wiremockRequests();
    const { term } = await startTf(terminal, {
      fixture: 'auto-merge/clean',
      log: requests.log,
      env: { GH_TOKEN: 'gho_auto_merge', TF_POLL_MS: '50' },
    });
    const merge = await requests.next(
      ({ method, url, body }) =>
        method === 'POST' &&
        url.endsWith('/graphql') &&
        String(body).includes('mergePullRequest('),
    );
    expect(JSON.parse(merge.body as string).variables).toEqual({
      pullRequestId: 'PR_node33',
      mergeMethod: 'MERGE',
    });
    // A warning would land as the merge answers. Two polls later it would be on screen.
    for (let poll = 0; poll < 2; poll += 1) {
      const earlier = new Set(requestLog(requests.log));
      await requests.next(
        request =>
          !earlier.has(request) &&
          request.method === 'GET' &&
          request.url.includes('/pulls?'),
      );
    }
    await expectTerminal(term.getByText('auto-merge #33')).notToBeVisible();
  });
});

/** tf turning on auto-merge for pull requests that were already open when it started (#434). */
describe('merging/auto-merge/auto-merge-level', () => {
  const isMutation =
    (name: string) =>
    ({ method, url, body }: { method: string; url: string; body: string }) =>
      method === 'POST' &&
      url.endsWith('/graphql') &&
      String(body).includes(name);
  const isEnable = isMutation('enablePullRequestAutoMerge');
  const isReady = isMutation('markPullRequestReady');
  const idOf = (request: { body?: unknown }) =>
    JSON.parse(request.body as string).variables.pullRequestId as string;

  /**
   * Every pull request is stamped 2020, long before tf starts: #34 already has auto-merge, #35 has none, #36 is a draft. #35 gets
   * the mutation, and #36 is marked ready before it gets it, since no pull request waits on Kevin (#1233). #34 never gets it,
   * across several refreshes.
   */
  test('It turns on auto-merge for an open pull request that was opened before tf started', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'auto-merge/before-start',
      log: requests.log,
      env: { GH_TOKEN: 'gho_auto_merge_level', TF_WATCH_MS: '200' },
    });
    const mutation = await requests.next(isEnable);
    expect(JSON.parse(mutation.body as string).variables).toEqual({
      pullRequestId: 'PR_node35',
      mergeMethod: 'MERGE',
    });
    const isList = ({ method, url }: { method: string; url: string }) =>
      method === 'GET' && url.includes('/pulls?') && url.includes('state=open');
    const lists = requestLog(requests.log).filter(isList).length;
    await vi.waitFor(
      () => {
        const enabled = requestLog(requests.log).filter(isEnable).map(idOf);
        if (
          requestLog(requests.log).filter(isList).length < lists + 3 ||
          !enabled.includes('PR_node36')
        ) {
          throw new Error('too few refreshes');
        }
      },
      { timeout: 10_000 },
    );
    const log = requestLog(requests.log);
    const ids = log.filter(isEnable).map(idOf);
    expect(ids).not.toContain('PR_node34');
    const draft = log
      .filter(request => isReady(request) || isEnable(request))
      .filter(request => idOf(request) === 'PR_node36');
    expect(isReady(draft[0])).toBe(true);
  });
});

/** tf turning on auto-merge for pull requests as they open. */
describe('merging/auto-merge/auto-merge', () => {
  /** #32, stamped 2099, opens after tf starts. tf reconciles auto-merge on every refresh, so it picks up new pull requests too. */
  test('It turns on auto-merge for a pull request opened after start', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'auto-merge/opened',
      log: requests.log,
      env: { GH_TOKEN: 'gho_auto_merge', TF_POLL_MS: '50' },
    });
    const mutation = await requests.next(
      ({ method, url, body }) =>
        method === 'POST' &&
        url.endsWith('/graphql') &&
        String(body).includes('enablePullRequestAutoMerge') &&
        String(body).includes('PR_node32'),
    );
    expect(JSON.parse(mutation.body as string).variables).toEqual({
      pullRequestId: 'PR_node32',
      mergeMethod: 'MERGE',
    });
  });
});

/**
 * tf merging a pull request that GitHub reports as unstable, where auto-merge can't be turned on (#1375). It replaces,
 * from outside, packages/gh's unit test of the same refusal (#2372).
 */
describe('merging/auto-merge/auto-merge-unstable', () => {
  /**
   * GitHub refuses auto-merge on a pull request in unstable status, one whose checks that aren't required are failing,
   * just as it does on a clean one. tf merges it at once with a merge commit instead of failing on every refresh.
   */
  test('It merges a pull request that GitHub says is unstable, with a merge commit', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'auto-merge/unstable',
      log: requests.log,
      env: { GH_TOKEN: 'gho_auto_merge_unstable', TF_POLL_MS: '50' },
    });
    const merge = await requests.next(
      ({ method, url, body }) =>
        method === 'POST' &&
        url.endsWith('/graphql') &&
        String(body).includes('mergePullRequest('),
    );
    expect(JSON.parse(merge.body as string).variables).toEqual({
      pullRequestId: 'PR_node33',
      mergeMethod: 'MERGE',
    });
  });
});

/**
 * No pull request waits on Kevin, so an open draft goes ready with auto-merge on, approved or not (#1233). Each spec runs
 * `tf run` on a fixture whose one open pull request, #41, is a draft with no review and no auto-merge, and reads what it
 * sent GitHub (#2370).
 */
describe('merging/pull-request-machine/draft-goes-ready', () => {
  interface Sent {
    method: string;
    url: string;
    body: string;
  }

  const isEnable = ({ url, body }: Sent) =>
    url.endsWith('/graphql') &&
    String(body).includes('enablePullRequestAutoMerge');

  const loopRequests = async (token: string) => {
    const { log } = await wiremockRequests();
    startLoop(await gitRepo(), {
      ...process.env,
      ...wiremockEnv('pull-request-machine/draft', log, token),
    });
    await vi.waitFor(
      () => {
        if (!requestLog(loopLog(log)).some(isEnable)) {
          throw new Error('auto-merge not yet sent');
        }
      },
      { timeout: 20_000 },
    );
    return requestLog(loopLog(log)) as Sent[];
  };

  /** A draft can't auto-merge, so tf marks it ready first and turns auto-merge on after. Drafts are ticked, not skipped. */
  test('A draft with no review is marked ready, then set to auto-merge', async () => {
    const mutations = (await loopRequests('gho_draft_ready'))
      .filter(({ url }) => url.endsWith('/graphql'))
      .map(({ body }) => String(body))
      .filter(body =>
        /markPullRequestReady|enablePullRequestAutoMerge/.test(body),
      );
    const [ready, autoMerge] = mutations;
    expect(ready).toMatch(/markPullRequestReady/);
    expect(autoMerge).toMatch(/enablePullRequestAutoMerge/);
    expect(JSON.parse(autoMerge ?? '{}').variables).toEqual({
      pullRequestId: 'PR_41',
      mergeMethod: 'MERGE',
    });
  }, 60_000);
});

/**
 * tf runs its loop in a checkout of any repository, here thekevinbot/sample-repo, and never reaches for its own (#1118).
 */
describe('reliability/run/second-repo', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  // #1118: tf runs its loop in a checkout of any repository, here thekevinbot/sample-repo, and never reaches for its own.
  const run = async (fixture: string) => {
    const requests = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture, requests.log, 'gho_sample_repo'),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd: await gitRepo('thekevinbot/sample-repo'),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    return requests;
  };

  const ownRepo = (log: string) =>
    requestLog(log)
      .map(({ url }) => url)
      .filter(url => url.includes('thekevinscott/twilightfactory'));

  /** Auto-merge goes to sample-repo's pull request, with no request to tf's own repository. */
  test('It turns on auto-merge for an open pull request of the repository it runs in', async () => {
    const requests = await run('run/sample-repo-pr');
    const mutation = await requests.next(
      ({ method, url, body }) =>
        method === 'POST' &&
        url.endsWith('/graphql') &&
        String(body).includes('enablePullRequestAutoMerge'),
    );
    expect(JSON.parse(mutation.body as string).variables).toEqual({
      pullRequestId: 'PR_node35',
      mergeMethod: 'MERGE',
    });
    expect(ownRepo(requests.log)).toEqual([]);
  });
});

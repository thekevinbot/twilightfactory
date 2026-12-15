/** 06-train/01-base, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { describe } from 'vitest';
import { expect } from 'vitest';
import { branchHead } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { landOnMain } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pathOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { bodyOf } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { git } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { listed } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_5 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_5 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_6 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_6 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { vi } from 'vitest';
import { branch } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { env } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { fixture as fixture_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { opened } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { pushTrain } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { repo as repo_7 } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { TRAIN_PR } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { trainRepo } from '../../../utils-scheduled-to-be-deleted/train-harness.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { startTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { test } from 'curtaincall-cli/vitest';

/**
 * A failed train whose only pull request doesn't merge onto main settles: the build writes that pull request's head
 * under "Left out" in the train pull request's body, and the next tick reads it back and leaves the train alone
 * (#2053). Without this, a label or pattern drift between writer and reader rebuilds the train on every tick. Driven
 * through `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/train-left-out', () => {
  const LEFT_OUT = "Left out, as they don't merge cleanly:";

  /**
   * The first tick tries #12, can't merge it, and names its head under "Left out". The next ticks read that list back
   * from the train pull request and don't rebuild: the body is written once and `train` stays where it is. GitHub still
   * reports #12 as clean; only git finds the conflict.
   */
  test('Under merge = train, a failed train whose only pull request conflicts on merge is rebuilt once, not every tick', async () => {
    const { origin, author, checkout, heads } = await repos_5([12]);
    writeFileSync(path.join(author, 'pull-12.txt'), 'from main\n');
    git(author, 'add', 'pull-12.txt');
    git(author, 'commit', '-q', '-m', 'from main');
    git(
      author,
      'push',
      '-q',
      'origin',
      'HEAD:refs/heads/main',
      'HEAD:refs/heads/train',
    );
    const train = git(author, 'rev-parse', 'HEAD');
    const head = heads[12] ?? '';
    const trainPull = { number: 40, ref: 'train', sha: train, autoMerge: true };
    const fixture = github([feeder(12, head), trainPull]);
    fixture.runs(train, trainRun(900, train, 'failure'));
    const loop = await runLoop_5(checkout, fixture.dir, { refresh: 3000 });
    const writes = () =>
      loop
        .sent()
        .filter(
          request =>
            request.method === 'PATCH' && pathOf(request) === '/pulls/40',
        );
    await expect.poll(() => writes().length, { timeout: 30_000 }).toBe(1);
    const written = String(
      bodyOf(writes()[0] ?? { method: '', url: '', body: '' })?.body,
    );
    // GitHub keeps the body tf wrote.
    fixture.write('pulls/40.json', { ...listed(trainPull), body: written });
    expect(written.slice(written.indexOf(LEFT_OUT))).toContain(
      `#12 at ${head}`,
    );
    const settled = loop.ticks();
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(settled + 6);
    expect(writes()).toHaveLength(1);
    expect(branchHead(origin, 'train')).toBe(train);
  }, 90_000);
});

/**
 * tf starts no more train runs than the repository's runners can take (#2330). Ten "Train tests" runs once waited on
 * GitHub at once, so only two moved and nothing landed for an hour. A train run still waiting for a runner shows the
 * runners are full, whatever their limit in that repository, so tf starts no other until it gets one. Driven through
 * `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/train-runners-busy', () => {
  /**
   * A fix train that conflicts with main would be rebuilt, which starts its run again (#2462). While another train's run
   * still waits for a runner, that run would only queue behind it, so tick after tick leaves the fix train as it is.
   */
  test('Under merge = train, a tick starts no train run while another train run waits for a runner', async () => {
    const { origin, author, checkout, heads } = await repos_6([12, 15]);
    const behind = buildBranch(author, 'split-40-a', [12], heads);
    const queued = buildBranch(author, 'split-40-b', [15], heads);
    landOnMain(author);
    const fixture = github([
      feeder(12, heads[12] ?? ''),
      feeder(15, heads[15] ?? ''),
      {
        number: 41,
        ref: 'split-40-a',
        sha: behind,
        autoMerge: true,
        conflicting: true,
      },
      { number: 42, ref: 'split-40-b', sha: queued, autoMerge: true },
    ]);
    fixture.runs(behind, trainRun(9, behind, 'success'));
    fixture.runs(queued, trainRun(10, queued, null, 'queued'));
    const loop = await runLoop_6(checkout, fixture.dir);
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(6);
    expect(branchHead(origin, 'split-40-a')).toBe(behind);
  }, 90_000);
});

/**
 * Trains when something breaks (#2379): a build git can't finish, a `train` branch or pull request removed by hand,
 * GitHub failing or stalling mid-tick, and tf restarting while a train tests. Each spec starts tf on a repo whose
 * origin is a local bare repo and watches only what tf pushes there, what it sends GitHub, and what its pane shows.
 */
describe('merging/trains/breakage', () => {
  // The origin's update hook logs each ref a push changes, in order, and refuses the ref named in `locked`, as a
  // server-side rule would.
  const watchPushes = (origin: string) => {
    const log = path.join(origin, 'pushes.log');
    const locked = path.join(origin, 'locked');
    const hook = path.join(origin, 'hooks', 'update');
    writeFileSync(
      hook,
      [
        '#!/bin/sh',
        `if [ -f '${locked}' ] && [ "$1" = "$(cat '${locked}')" ]; then echo "$1 is locked" >&2; exit 1; fi`,
        `echo "$1 $3" >> '${log}'`,
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    return {
      pushes: () =>
        existsSync(log)
          ? readFileSync(log, 'utf8')
              .trim()
              .split('\n')
              .map(line => line.split(' ')[0]?.replace('refs/heads/', '') ?? '')
          : [],
      lock: (ref: string) => writeFileSync(locked, ref),
      unlock: () => rmSync(locked, { force: true }),
    };
  };

  const runsPath = (sha: string) =>
    `repos/${repo_7}/actions/workflows/train-tests.yml/runs?head_sha=${sha}`;

  // How many reads tf has sent GitHub of `fixturePath`: its path, and each of its query params among the request's.
  const reads = (log: string, fixturePath: string) => {
    const [want = '', query = ''] = fixturePath.split('?');
    const params = [...new URLSearchParams(query)];
    return requestLog(log).filter(({ method, url }) => {
      const { pathname, searchParams } = new URL(url);
      return (
        method === 'GET' &&
        pathname === `/${want}` &&
        params.every(([key, value]) => searchParams.get(key) === value)
      );
    }).length;
  };

  const waitForReads = (log: string, prefix: string, count: number) =>
    vi.waitFor(
      () => {
        const seen = reads(log, prefix);
        if (seen < count) {
          throw new Error(`${seen} of ${count} reads of ${prefix}`);
        }
      },
      { timeout: 15_000, interval: 100 },
    );

  /** tf stores nothing, so a restart mid-train derives the same train from git and GitHub and leaves it be (#2379). */
  describe('tf restarting mid-train', () => {
    /**
     * With the train's run in progress, a tf killed and started again must find the train it built and wait on its run:
     * no push to origin, no new pull request, no second auto-merge, while it ticks.
     */
    test('A tf started again while the train tests neither rebuilds the train nor opens or arms a pull request', async ({
      terminal,
    }) => {
      const { cwd, origin, main, heads } = await trainRepo([12, 15]);
      const train = pushTrain(cwd, main, heads);
      const { pushes } = watchPushes(origin);
      const runs = runsPath(train);
      const requests = await wiremockRequests();
      const options = {
        fixture: fixture_7(heads, {
          train,
          runs: { [train]: { status: 'in_progress' } },
        }),
        log: requests.log,
        cwd,
        env,
      };

      const first = await startTf(terminal, options);
      await waitForReads(requests.log, runs, 2);
      first.term.kill();
      const before = reads(requests.log, runs);

      await startTf(terminal, options);
      await waitForReads(requests.log, runs, before + 3);

      expect(branch(origin, 'train')).toBe(train);
      expect(pushes()).toEqual([]);
      expect(opened(requests.log)).toEqual([]);
      expect(
        requestLog(requests.log).filter(
          ({ url, body }) =>
            url.endsWith('/graphql') && body.includes(`PR_${TRAIN_PR}`),
        ),
      ).toEqual([]);
    }, 45_000);
  });
});

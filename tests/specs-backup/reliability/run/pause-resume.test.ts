/**
 * `tf pause` stops a running loop's machines and drops what it holds, and `tf resume` starts them again on the repo and
 * GitHub as they are then, as a fresh loop would. Specs share one loop per file this way and reset it between tests, so
 * they no longer pay a loop's start in every test (#3669).
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { cli, runtimeDir } from '../../../utils/tf.ts';
import { buildBranch, feeder, fixTrains, git, github, repo, repos, runLoop, trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';

// `tf <command>` in the checkout, with the loop's env so it finds the loop's socket. Resolves to its exit code.
const tf = async (cwd: string, env: NodeJS.ProcessEnv, command: string) => {
  try {
    await promisify(execFile)(cli[0], [...cli.slice(1), command], { cwd, env });
    return 0;
  } catch (error) {
    return (error as { code?: number }).code ?? 1;
  }
};

const REFRESH_MS = 2000;

// tf's clock, set by the spec as seconds ahead of real time in a file libfaketime reads (#3656). Read on every clock
// call, so an advance shows at once.
const drivenClock = () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'tf-clock-')), 'offset');
  writeFileSync(file, '+0\n');
  const env = {
    LD_PRELOAD: '/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1',
    FAKETIME_TIMESTAMP_FILE: file,
    FAKETIME_NO_CACHE: '1',
  };
  return { env, set: (seconds: number) => writeFileSync(file, `+${seconds}\n`) };
};

// The time on the loop's clock, from the Date header of its answer over its socket.
const loopNow = (runtime: string) =>
  new Promise<number>((resolve, reject) => {
    const socketPath = path.join(runtime, 'twilightfactory', `${repo.replaceAll(/[^A-Za-z0-9]+/g, '-')}.sock`);
    request({ socketPath, path: '/active' }, res => {
      res.resume();
      resolve(Date.parse(res.headers.date ?? ''));
    })
      .on('error', reject)
      .end();
  });

/**
 * A paused loop ticks no more, and a resumed one acts again on what it finds. The spec moves the paused loop's clock
 * past ten refresh intervals, a step at a time, and waits each time for the loop to answer from the new time, so the
 * quiet stretch costs no real seconds (#3740). Here the split it made is undone while it is paused, on origin and in
 * its checkout's copy of tf's files, and the resumed loop splits the failed train again. A loop that kept its old
 * reads or files would see the split as done.
 */
test.skip('tf pause stops the loop, and tf resume starts it again on the repo and GitHub as they are now', async () => {
  const { origin, author, checkout, heads } = await repos([12, 15]);
  const train = buildBranch(author, 'train', [12, 15], heads);
  const fixture = github([feeder(12, heads[12] ?? ''), feeder(15, heads[15] ?? ''), { number: 40, ref: 'train', sha: train, autoMerge: true }]);
  fixture.runs(train, trainRun(900, train, 'failure'));
  const clock = drivenClock();
  const runtime = runtimeDir();
  const loop = await runLoop(checkout, fixture.dir, { refresh: REFRESH_MS, runtime, env: clock.env });
  await expect.poll(() => fixTrains(origin), { timeout: 30_000 }).toEqual(['split-40-a', 'split-40-b']);

  expect(await tf(checkout, loop.env, 'pause')).toBe(0);
  const ticks = loop.ticks();
  // Steps stay well under a minute, so no request to the loop outlives Node's sixty-second header timeout on a jump.
  for (const seconds of [5, 10, 15, 20]) {
    clock.set(seconds);
    // The Date header has whole seconds.
    const due = Date.now() + (seconds - 1) * 1000;
    await expect.poll(() => loopNow(runtime), { timeout: 10_000 }).toBeGreaterThanOrEqual(due);
  }
  expect(loop.ticks()).toBe(ticks);

  git(origin, 'branch', '-D', 'split-40-a', 'split-40-b');
  git(checkout, 'fetch', '-q', '--prune', 'origin');
  git(checkout, 'clean', '-qffdx');
  git(checkout, 'worktree', 'prune');
  git(checkout, 'checkout', '-q', '-f', 'main');
  for (const branch of git(checkout, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n')) {
    if (branch !== 'main') {
      git(checkout, 'branch', '-q', '-D', branch);
    }
  }
  // The repo's config is untracked here, so the clean took it.
  writeFileSync(path.join(checkout, '.twilightfactory.toml'), 'merge = "train"\n');
  expect(fixTrains(origin)).toEqual([]);

  expect(await tf(checkout, loop.env, 'resume')).toBe(0);
  await expect.poll(() => fixTrains(origin), { timeout: 30_000 }).toEqual(['split-40-a', 'split-40-b']);
}, 90_000);

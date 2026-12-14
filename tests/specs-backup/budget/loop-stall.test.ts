/**
 * The budget for how often tf's loop stalls on its own work while nothing happens (#3697). The live loop stalled 200 to
 * 350 ms at a time at about half a core, and a command that came in during a stall waited it out. A profile showed the
 * loop's thread blocked starting git processes three quarters of the time: each start copies the loop's memory map, so it
 * costs more the bigger the loop grows, and the loop started git once per closed pull request on every tick. Kevin wants
 * tf "blazing fast", with most of it answering "in under .1s" (#3679).
 */
import { type ChildProcess, execFile, execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, onTestFinished, test } from 'vitest';
import { wiremockEnv } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { cli } from '../../utils/tf.ts';

// A repo with a long history: tf keeps every pull request it has seen, and this one has thousands.
const CLOSED_PULLS = 300;
const REFRESH_MS = 1000;
const MEASURED_MS = 5000;
// An idle loop reads a few refs a tick, not one per pull request that ever closed. Set without a CI number; ratchet it
// from the count the CI log keeps.
const GIT_PER_SECOND = 20;
// A command that lands on a stall waits it out, so the slowest answer shows one. The commands budget is 150 ms for the
// median (#3659); this is the worst of the window.
const SLOWEST_MS = 250;

const REPO = 'thekevinscott/twilightfactory';

// tf's idle fixture, with a history of merged pull requests in tf's store of every pull request it has seen.
const fixture = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-stall-'));
  cpSync(fileURLToPath(new URL('../../fixtures/state/waiting', import.meta.url)), dir, { recursive: true });
  const merged = Array.from({ length: CLOSED_PULLS }, (_, index) => ({
    number: 1000 + index,
    title: '',
    body: '',
    url: `https://github.com/${REPO}/pull/${1000 + index}`,
    author: { login: 'thekevinbot' },
    headRefName: `issue-${1000 + index}`,
    baseRefName: 'main',
    headRefOid: `head${index}`,
    state: 'MERGED',
    isDraft: false,
    mergeable: 'MERGEABLE',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    mergedAt: null,
    mergeCommit: null,
    closingIssuesReferences: { nodes: [] },
    comments: { nodes: [] },
    reviewThreads: { nodes: [] },
  }));
  const records = { data: { repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: merged } } } };
  writeFileSync(path.join(dir, 'api.github.com/graphql#PullRequestRecords.json'), JSON.stringify(records));
  return dir;
};

// git first on the loop's PATH, logging each start, so the spec counts the processes the loop starts and nothing else.
const countingGit = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-git-'));
  const log = path.join(dir, 'starts.log');
  writeFileSync(log, '');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  mkdirSync(path.join(dir, 'bin'));
  const shim = path.join(dir, 'bin', 'git');
  writeFileSync(shim, `#!/bin/sh\necho "$*" >> '${log}'\nexec '${real}' "$@"\n`);
  chmodSync(shim, 0o755);
  return { bin: path.join(dir, 'bin'), starts: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
};

// Under `--ticks` the loop prints a `settled:` line once it goes quiet: every watch has answered its first poll and no
// machine runs (#3681). The window starts there rather than after a set warm-up (#3742).
const settled = (loop: ChildProcess) =>
  new Promise<void>((resolve, reject) => {
    let output = '';
    loop.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      if (/^settled: \d+ state reads$/m.test(output)) {
        resolve();
      }
    });
    loop.once('exit', code => reject(new Error(`tf's loop exited with ${code} before it settled`)));
  });

const tf = async (cwd: string, env: NodeJS.ProcessEnv, args: string[]) => {
  const started = performance.now();
  await promisify(execFile)(cli[0], [...cli.slice(1), ...args], { cwd, env, encoding: 'utf8' });
  return Math.round(performance.now() - started);
};

/** An idle loop over a long history of merged pull requests: how many git processes it starts a second, and the slowest answer to a command while it runs. */
test(`tf's idle loop starts at most ${GIT_PER_SECOND} git processes a second and answers every command within ${SLOWEST_MS}ms`, {
  timeout: 60_000,
}, async () => {
  const cwd = await gitRepo();
  const git = countingGit();
  const env = {
    ...process.env,
    ...wiremockEnv(fixture(), undefined, 'gho_stall'),

    TF_REFRESH_MS: String(REFRESH_MS),
    TF_POLL_MS: String(REFRESH_MS),
    XDG_RUNTIME_DIR: mkdtempSync(path.join(tmpdir(), 'tf-runtime-')),
  };
  const loop = spawn(cli[0], [...cli.slice(1), 'run', '--ticks'], {
    cwd,
    env: { ...env, PATH: `${git.bin}:${process.env.PATH}` },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const quiet = settled(loop);
  onTestFinished(() => {
    loop.kill('SIGKILL');
  });
  let answered = false;
  while (!answered) {
    answered = await tf(cwd, env, ['settings', '--json']).then(
      () => true,
      () => false,
    );
  }
  await quiet;
  const before = git.starts().length;
  const started = performance.now();
  const answers: number[] = [];
  while (performance.now() - started < MEASURED_MS) {
    answers.push(await tf(cwd, env, ['settings', '--json']));
  }
  const starts = git.starts().slice(before);
  const perSecond = Math.round((starts.length * 1000) / (performance.now() - started));
  const slowest = Math.max(...answers);
  const kinds = Object.entries(Object.groupBy(starts, start => start.split(' ').slice(0, 3).join(' ')))
    .map(([kind, each]) => [kind, each?.length ?? 0] as const)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  process.stdout.write(
    `tf idle loop: ${perSecond} git starts/s (budget ${GIT_PER_SECOND}), most ${JSON.stringify(kinds)}; slowest answer ${slowest} ms (budget ${SLOWEST_MS}) of ${JSON.stringify(answers)}\n`,
  );
  expect.soft(perSecond, `git processes the idle loop started a second; most started: ${JSON.stringify(kinds)}`).toBeLessThanOrEqual(GIT_PER_SECOND);
  expect.soft(slowest, `slowest ms for tf settings --json while the loop ran, of ${JSON.stringify(answers)}`).toBeLessThanOrEqual(SLOWEST_MS);
});

/** 05-pull-request/01-base, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import type { ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { expect } from 'vitest';
import { test } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { buildBranch } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { feeder } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { github } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { commit } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { contains } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { git as git_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { pushPull } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { repos as repos_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { runLoop as runLoop_3 } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { describe } from 'vitest';

/**
 * An issue and its pull request share `.worktrees/issue-<N>`, and one agent at a time works there (#1489). tf reads the other
 * agent's state file from that worktree into each machine (#1537). Run through `tf run`, reading its journal and the
 * requests it sends; a second issue or pull request with no agent beside it shows a tick went by (#2370).
 */
describe('agent-lifecycle/shared-worktree-agents', () => {
  const API = 'api.github.com/repos/thekevinscott/twilightfactory';

  const children: ChildProcess[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
      { cwd, encoding: 'utf8' },
    ).trim();

  // Each key a file under the fixture folder, each value its JSON answer.
  const fixture = (answers: Record<string, unknown>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-shared-worktree-'));
    const all = {
      [`${API}/issues.json`]: [],
      [`${API}/pulls.json`]: [],
      [`${API}/actions/workflows/tests.yml/runs.json`]: {
        total_count: 0,
        workflow_runs: [],
      },
      'api.github.com/graphql.json': { data: {} },
      ...answers,
    };
    for (const [file, answer] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), JSON.stringify(answer));
    }
    return dir;
  };

  // A repo whose `.worktrees/issue-12` holds an agent at work, under `stateFile`.
  const workingIn = async (stateFile: string) => {
    const cwd = await gitRepo();
    git(
      cwd,
      'worktree',
      'add',
      '-q',
      path.join('.worktrees', 'issue-12'),
      '-b',
      'issue-12',
    );
    const file = path.join(cwd, '.worktrees', 'issue-12', stateFile);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ state: 'working', pid: process.pid, tries: 1 }),
    );
    return cwd;
  };

  // `tf run` in `cwd`, ticking every 200 ms. Returns its journal so far.
  const loop = (cwd: string, fixtureDir: string, log: string) => {
    const env = {
      ...process.env,
      ...wiremockEnv(fixtureDir, log, 'gho_shared_worktree'),

      TF_WATCH_MS: '200',
      TF_REFRESH_MS: '200',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(child);
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return () => output;
  };

  // Each start by the subagent's name, as the mod gives it: `issue #N` or `pr #N`.
  const startsOf = (journal: string) =>
    journal
      .split('\n')
      .filter(line => line.startsWith('agent: start '))
      .map(line => {
        const { kind, number } = JSON.parse(
          line.slice('agent: start '.length),
        ) as { kind: string; number: number };
        return `${kind} #${number}`;
      });

  const poll = { timeout: 30_000, interval: 50 };

  const pullRequest = (number: number, head: string, autoMerge: boolean) => ({
    number,
    node_id: `PR_${number}`,
    title: `Pull request ${number}`,
    body: null,
    head: { ref: head, sha: 'abc' },
    base: { ref: 'main' },
    html_url: `https://github.com/thekevinscott/twilightfactory/pull/${number}`,
    draft: false,
    user: { login: 'thekevinbot' },
    auto_merge: autoMerge ? { merge_method: 'merge' } : null,
    labels: [],
    created_at: '2020-01-01T00:00:00Z',
    updated_at: '2020-01-01T00:00:00Z',
  });

  // #40 on issue-12 and #41 beside it, both conflicting. #41 turns auto-merge off, which marks a tick.
  const conflicted = (autoMerge: boolean) =>
    fixture({
      [`${API}/pulls.json`]: [
        pullRequest(40, 'issue-12', autoMerge),
        pullRequest(41, 'b41', true),
      ],
      [`${API}/issues/40/comments.json`]: [],
      [`${API}/issues/41/comments.json`]: [],
      [`${API}/pulls/40.json`]: { mergeable_state: 'dirty' },
      [`${API}/pulls/41.json`]: { mergeable_state: 'dirty' },
      'api.github.com/graphql#Conflicts.json': {
        data: {
          repository: {
            pullRequests: {
              nodes: [
                { number: 40, mergeable: 'CONFLICTING' },
                { number: 41, mergeable: 'CONFLICTING' },
              ],
            },
          },
        },
      },
    });

  interface Sent {
    method: string;
    url: string;
    body: unknown;
  }

  const disabled = (sent: Sent[], nodeId: string) =>
    sent.some(
      ({ url, body }) =>
        url.endsWith('/graphql') &&
        String(body).includes('disablePullRequestAutoMerge') &&
        String(body).includes(nodeId),
    );

  /** With auto-merge already off, the pull request just waits for the issue's agent to finish. */
  test('A conflicted pull request with auto-merge off keeps it off and starts no agent while its issue agent works', async () => {
    const { log } = await wiremockRequests();
    const cwd = await workingIn('.state/agent/agent.json');
    const journal = loop(cwd, conflicted(false), log);
    await expect
      .poll(() => disabled(requestLog(log) as Sent[], 'PR_41'), poll)
      .toBe(true);
    expect(disabled(requestLog(log) as Sent[], 'PR_40')).toBe(false);
    expect(startsOf(journal())).not.toContain('pr #40');
  }, 60_000);
});

/**
 * Under merge = "train", a failed train with more than one pull request splits into fix trains, and a failed train with
 * one sends that pull request back to its agent with the failure (#1856). Before, both waited forever. Driven through
 * `tf run` against a local origin and fixture GitHub, with the spec answering agent starts as the mod would (#2370).
 * The file's tests share one loop, reset between them (#3669).
 */
describe('merging/train/failed-train', () => {
  const { repos, runLoop } = sharedLoop();

  // GitHub after the train's tests failed: the feeders without auto-merge, the train's pull request #40 with it.
  const failedTrain = async (pulls: number[], run = 900) => {
    const { origin, author, checkout, heads } = await repos(pulls);
    const train = buildBranch(author, 'train', pulls, heads);
    const fixture = github([
      ...pulls.map(number => feeder(number, heads[number] ?? '')),
      { number: 40, ref: 'train', sha: train, autoMerge: true },
    ]);
    fixture.runs(train, trainRun(run, train, 'failure'));
    return { origin, author, checkout, fixture, train };
  };

  /**
   * A culprit stays named until its agent pushes or main moves (#1992). Once its agent answered the failed run with a
   * comment, the pull request must not start it again, or it would post the same comment on every tick (#2048).
   */
  test("Under merge = train, a culprit whose agent commented after the failed run doesn't start its agent again", async () => {
    const { fixture } = await failedTrain([12]);
    fixture.tfComment(12, '2026-12-02T01:00:00Z');
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect
      .poll(loop.ticks, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(6);
    expect(loop.starts(12)).toBe(0);
  }, 90_000);
});

/**
 * A failed train that carried more than one pull request names no culprit, even once all but one of them have pushed
 * since its run (#3279). The run tested them together, so it says nothing about the one left alone. Driven through
 * `tf run` against a local origin and fixture GitHub (#2370).
 */
describe('merging/train/fix-train-moved-member', () => {
  // `train-2`, pull request #40, built from main with #12 and #15; its run 900 failed. Then #15's agent pushed a new head.
  const movedAfterFailure = async () => {
    const setup = await repos_3([12, 15]);
    const failed = buildBranch(setup.author, 'train-2', [12, 15], setup.heads);
    git_3(setup.author, 'checkout', '-q', 'issue-15');
    const pushed = commit(setup.author, 'fix-15.txt');
    git_3(setup.author, 'checkout', '-q', 'main');
    pushPull(setup.author, 15, pushed);
    const fixture = github([
      feeder(12, setup.heads[12] ?? ''),
      feeder(15, pushed),
      { number: 40, ref: 'train-2', sha: failed, autoMerge: true },
    ]);
    fixture.runs(failed, trainRun(900, failed, 'failure'));
    return { ...setup, fixture };
  };

  /**
   * Seen 2026-12-11: train 2 failed with #3035 and #3058 aboard. #3058 pushed, and #3035's agent got the run's failures,
   * which came from #3058. The pull request left aboard must be tested alone before its agent gets any failures.
   */
  test("Under merge = train, a failed two-member train whose other member pushed does not start the remaining one's agent", async () => {
    const { origin, checkout, heads, fixture } = await movedAfterFailure();
    const loop = await runLoop_3(checkout, fixture.dir, { mod: true });
    await expect
      .poll(() => contains(origin, heads[12] ?? '', 'refs/heads/split-40-a'), {
        timeout: 30_000,
      })
      .toBe(true);
    expect(loop.starts(12)).toBe(0);
  }, 90_000);
});

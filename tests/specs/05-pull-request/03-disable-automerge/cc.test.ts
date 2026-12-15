/** 05-pull-request/03-disable-automerge, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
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
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { loopLog } from '../../../utils-scheduled-to-be-deleted/tf.ts';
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

  /**
   * A conflicted pull request would normally start an agent to merge `main` in. With the issue's agent working in the same worktree,
   * it only turns auto-merge off and waits.
   */
  test('A conflicted pull request with auto-merge on turns it off and starts no agent while its issue agent works', async () => {
    const { log } = await wiremockRequests();
    const cwd = await workingIn('.state/agent/agent.json');
    const journal = loop(cwd, conflicted(true), log);
    await expect
      .poll(() => disabled(requestLog(log) as Sent[], 'PR_40'), poll)
      .toBe(true);
    expect(startsOf(journal())).not.toContain('pr #40');
  }, 60_000);
});

/**
 * tf turning auto-merge off on a pull request that conflicts with main, before anything works on it (#915, #1198). It
 * replaces, from outside, the pull-request machine's unit row for a conflict with auto-merge on (#2372).
 */
describe('merging/auto-merge/auto-merge-off-on-conflict', () => {
  const isDisable = ({
    method,
    url,
    body,
  }: {
    method: string;
    url: string;
    body: string;
  }) =>
    method === 'POST' &&
    url.endsWith('/graphql') &&
    String(body).includes('disablePullRequestAutoMerge');

  /**
   * #33 has auto-merge on and GitHub says it conflicts. tf turns auto-merge off first, so a half-done fix of the
   * conflict can't land, and never turns it back on while the conflict stands.
   */
  test('It turns auto-merge off on a pull request that conflicts with main', async () => {
    const requests = await wiremockRequests();
    await runTf({
      fixture: 'auto-merge/conflicted',
      log: requests.log,
      env: { GH_TOKEN: 'gho_auto_merge_conflicted', TF_POLL_MS: '50' },
    });
    const mutation = await requests.next(isDisable);
    expect(JSON.parse(mutation.body as string).variables).toEqual({
      pullRequestId: 'PR_node33',
    });
    expect(
      requestLog(requests.log).some(({ body }) =>
        String(body).includes('enablePullRequestAutoMerge'),
      ),
    ).toBe(false);
  });
});

/**
 * A merge state tf read for a pull request's old head says nothing about its new one. After an agent's merge of main is
 * pushed, tf's copy can still say the pull request conflicts until gh's next poll, and tf started a second conflict
 * agent on it (#3572). Run through `tf run` on two open pull requests with auto-merge on, both read as conflicting:
 * #1 for the head it has, #2 for a head it no longer has.
 */
describe('merging/pull-request-machine/stale-merge-state', () => {
  const write = (file: string, body: unknown) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(body));
  };

  const listed = (number: number, sha: string) => ({
    number,
    node_id: `PR_${number}`,
    title: `Pull request ${number}`,
    body: null,
    head: { ref: `b${number}`, sha },
    base: { ref: 'main' },
    html_url: `https://github.com/thekevinscott/twilightfactory/pull/${number}`,
    draft: false,
    user: { login: 'thekevinbot' },
    auto_merge: { merge_method: 'merge' },
    labels: [],
    created_at: '2020-01-01T00:00:00Z',
    updated_at: '2020-01-01T00:00:00Z',
  });

  const fixture = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-stale-merge-state-'));
    const api = path.join(dir, 'api.github.com');
    const repo = path.join(api, 'repos', 'thekevinscott', 'twilightfactory');
    write(path.join(repo, 'pulls.json'), [
      listed(1, 'one'),
      listed(2, 'merged-main'),
    ]);
    write(path.join(repo, 'issues.json'), []);
    for (const number of [1, 2]) {
      write(path.join(repo, 'issues', String(number), 'comments.json'), []);
    }
    const nodes = [
      {
        number: 1,
        headRefOid: 'one',
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
      },
      {
        number: 2,
        headRefOid: 'before-merge',
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
      },
    ];
    write(path.join(api, 'graphql.json'), { data: {} });
    write(path.join(api, ['graphql', 'Conflicts.json'].join('#')), {
      data: { repository: { pullRequests: { nodes } } },
    });
    return dir;
  };

  interface Sent {
    url: string;
    body: string;
  }

  const disables =
    (id: string) =>
    ({ url, body }: Sent) =>
      url.endsWith('/graphql') &&
      String(body).includes('disablePullRequestAutoMerge') &&
      String(body).includes(id);

  /**
   * tf turns auto-merge off on #1, which conflicts at its head, and leaves #2 alone: its conflict was read for a head
   * it no longer has (#3572).
   */
  test('A pull request read as conflicting for an older head does not count as conflicting', async () => {
    const { log } = await wiremockRequests();
    startLoop(await gitRepo(), {
      ...process.env,
      ...wiremockEnv(fixture(), log, 'gho_stale_merge_state'),
      TF_REFRESH_MS: '200',
    });
    const sent = () => requestLog(loopLog(log)) as Sent[];
    await expect
      .poll(() => sent().filter(disables('PR_1')).length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    expect(sent().filter(disables('PR_2'))).toEqual([]);
  }, 60_000);
});

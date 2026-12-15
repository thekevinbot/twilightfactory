/** 03-issue/02-agent, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { vi } from 'vitest';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { BRANCH } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { change } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { created } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { git } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { ISSUE_STATE } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { issueEntry } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { poll } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { readState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { remoteHead } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { sharedDelivery } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { worktree } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { writeState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach } from 'vitest';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

/**
 * Claiming an issue whose agent the pane's `a` key already started. A "Claimed again" comment there counted as a change, so tf
 * started a second agent on #1125 once the first finished, instead of delivering its commits (#1250). Driven through
 * `tf claim --started` (#2370).
 */
describe('agent-lifecycle/claim-started', () => {
  /** With the agent already started, claiming only adds the `claim` label. There is no complete label left to drop (#1463). */
  test('Claiming an issue whose agent the pane already started posts no comment and touches no label but claim', async () => {
    const cwd = await gitRepo();
    const file = path.join(
      cwd,
      '.worktrees',
      'issue-12',
      '.state',
      'agent',
      'agent.json',
    );
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ state: 'complete', tries: 1, finished: true }),
    );
    const { log } = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv('claim/issue', log, 'gho_claim'),
    };
    await promisify(execFile)(
      cli[0],
      [...cli.slice(1), 'claim', '12', '--started'],
      { cwd, env, encoding: 'utf8' },
    );
    expect(
      requestLog(log).map(
        ({ method, url }) => `${method} ${new URL(url).pathname}`,
      ),
    ).toEqual(['POST /repos/thekevinscott/twilightfactory/issues/12/labels']);
  }, 60_000);
});

/**
 * Re-claiming an issue whose agent finished must start a new agent. Only a change on the target does that, and a comment is one
 * (#1164). With no complete label, the agent's state file says it finished (#1463). Driven through `tf claim` (#2370).
 */
describe('agent-lifecycle/claim', () => {
  // `tf claim 12` in a checkout whose issue-12 agent left `state`, and the comments it posted, as `<number>/comments` and body.
  const claimWith = async (fixture: string, state: object | undefined) => {
    const cwd = await gitRepo();
    if (state) {
      const file = path.join(
        cwd,
        '.worktrees',
        'issue-12',
        '.state',
        'agent',
        'agent.json',
      );
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(state));
    }
    const { log } = await wiremockRequests();
    const env = { ...process.env, ...wiremockEnv(fixture, log, 'gho_claim') };
    await promisify(execFile)(cli[0], [...cli.slice(1), 'claim', '12'], {
      cwd,
      env,
      encoding: 'utf8',
    });
    return requestLog(log)
      .filter(
        ({ method, url }) =>
          method === 'POST' && /\/issues\/\d+\/comments$/.test(url),
      )
      .map(({ url, body }) => ({
        target: url.replace(/.*\/issues\//, ''),
        body: String(JSON.parse(body).body),
      }));
  };

  /** No state file, or an agent still working, means nothing to restart, so claiming leaves the issue quiet. */
  test('Claiming an issue no agent finished posts no comment', async () => {
    expect(await claimWith('claim/issue', undefined)).toEqual([]);
    expect(
      await claimWith('claim/issue', { state: 'working', tries: 1 }),
    ).toEqual([]);
  }, 60_000);
});

/**
 * The a key claims the issue it starts an agent on, so tf delivers that agent's work (#1131).
 */
describe('agent-lifecycle/tf-mod-agent-key-claims', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const claims = (log: string, issue: number) =>
    requestLog(log).some(
      ({ method, url, body }) =>
        method === 'POST' &&
        url.endsWith(`/issues/${issue}/labels`) &&
        body.includes('"claim"'),
    );

  /** The agent a started was told to push and open its own PR. a now also claims the issue, so tf delivers its work (#1131). */
  test("a on an issue's row claims the issue for the agent it starts", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const env = {
      ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const term = startClaude(terminal, await gitRepo(), mod, env, {
      cols: 160,
    });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('a start an agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expect.poll(() => claims(log, 91), { timeout: 15_000 }).toBe(true);
  }, 60_000);
});

/**
 * The a key and /clear on an issue whose agent already finished (#1461).
 */
describe('agent-lifecycle/tf-mod-agent-key-complete', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const claims = (log: string, issue: number) =>
    requestLog(log).some(
      ({ method, url, body }) =>
        method === 'POST' &&
        url.endsWith(`/issues/${issue}/labels`) &&
        body.includes('"claim"'),
    );

  // #91 is labeled claim and complete: its agent ended, and its worktree's state file says so.
  const finishedRepo = async () => {
    const cwd = await gitRepo();
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd, stdio: 'ignore' },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
    return { cwd, stateFile };
  };

  /** An open issue always gets an agent, so a finished one has no "done" to guard. One press starts it (#1463, #1250). */
  test('a on an issue whose agent finished starts a new agent on one press', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const { cwd } = await finishedRepo();
    const env = {
      ...wiremockEnv('claude-code/issue-view-complete', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('a start an agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expect.poll(() => claims(log, 91), { timeout: 15_000 }).toBe(true);
  }, 60_000);
});

/** The a key starts an agent straight from the issue list (#569). */
describe('agent-lifecycle/tf-mod-issue-row-agent', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * a works from the list without opening the issue, and the agent gets its own worktree so it never touches the main
   * checkout (#569).
   */
  test('It starts an agent on the ringed issue row when a is pressed in the list, in a worktree of its own', async ({
    terminal,
  }) => {
    const { log, next } = await wiremockRequests();
    const cwd = await gitRepo();
    const term = startClaude(
      terminal,
      cwd,
      mod,
      { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod') },
      { cols: 160 },
    );
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('a start an agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    const toAgent = ({ url, body: sent }: { url: string; body: string }) =>
      url.includes('/v1/messages') && sent.includes('Work on issue #91');
    const { body } = await next(toAgent);
    expect(body).toContain(
      'https://github.com/thekevinscott/twilightfactory/issues/91',
    );
    expect(existsSync(path.join(cwd, '.worktrees/issue-91'))).toBe(true);
    // The list stays: a starts the agent without opening the issue.
    expect(term.getByText('start agent').cells).toEqual([]);
  }, 60_000);
});

/**
 * Which open issues tf starts an agent on: a claimed one, or with auto-pickup on any open one, but never one labeled
 * icebox or blocked by an open issue (#2377). The spec reads from `tf run`'s output which agents tf asks its mod to
 * start.
 */
describe('agent-lifecycle/agent-starts/issue-pickup', () => {
  // #91 is claimed, #92 claimed and iceboxed, #93 claimed and blocked by #94, and #94 and #96 have no labels.
  const FIXTURE = 'agent-starts/issue-list';
  // Enough of the loop's polls, each one read of the issue list, for any agent tf would start to have started.
  const READS = 6;

  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  const names = (agents: Awaited<ReturnType<typeof runTf>>) =>
    [
      ...new Set(
        agents
          .requests()
          .flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])),
      ),
    ].sort();

  const listReads = (log: string) =>
    requestLog(log).filter(({ url }) =>
      url.includes('/twilightfactory/issues?'),
    ).length;

  const afterReads = async (log: string) => {
    const seen = listReads(log);
    await vi.waitFor(
      () => {
        if (listReads(log) < seen + READS) {
          throw new Error('the loop has not polled enough yet');
        }
      },
      { timeout: 20_000, interval: 200 },
    );
  };

  /**
   * With auto-pickup off, only the claimed issue that is neither iceboxed nor blocked gets an agent. Unclaimed issues wait
   * for a claim.
   */
  test('With auto-pickup off, only a claimed issue that is neither iceboxed nor blocked gets an agent', async () => {
    const { log } = await wiremockRequests();
    const agents = await runTf({
      fixture: FIXTURE,
      log,
      env: { ...EVERY, GH_TOKEN: 'gho_pickup_off' },
    });
    await vi.waitFor(() => expect(names(agents)).toEqual(['issue #91']), {
      timeout: 20_000,
      interval: 200,
    });
    await afterReads(log);
    expect(names(agents)).toEqual(['issue #91']);
  }, 60_000);

  /**
   * Turning auto-pickup on with `tf set` while the loop runs starts an agent on every open issue without a claim, except
   * the iceboxed and the blocked ones.
   */
  test('With auto-pickup on, every open issue gets an agent except the iceboxed and the blocked one', async () => {
    const { log } = await wiremockRequests();
    const agents = await runTf({
      fixture: FIXTURE,
      log,
      env: { ...EVERY, GH_TOKEN: 'gho_pickup_on' },
    });
    await vi.waitFor(() => expect(names(agents)).toEqual(['issue #91']), {
      timeout: 20_000,
      interval: 200,
    });
    agents.tf('set', 'auto-pickup', 'true');
    await vi.waitFor(
      () =>
        expect(names(agents)).toEqual(['issue #91', 'issue #94', 'issue #96']),
      { timeout: 20_000, interval: 200 },
    );
    await afterReads(log);
    expect(names(agents)).toEqual(['issue #91', 'issue #94', 'issue #96']);
  }, 60_000);
});

/**
 * Kevin closing an issue's pull request unmerged rejects its commits: tf never pushes them into another pull request
 * (#1103). With the issue still open, the agent gets a fresh try from main (#1115), and commits it made after the
 * rejected ones are kept (#1518). Driven through `tf run` against a bare origin and fixture GitHub (#2370). The file's
 * tests share one loop, reset between them (#3677).
 */
describe('merging/delivery/rejected-pull-request', () => {
  const { delivery, runLoop } = sharedDelivery();

  const subjects = (dir: string) =>
    git(dir, 'log', '--format=%s', 'origin/main..HEAD')
      .split('\n')
      .filter(Boolean);

  // The agent's commit, pushed, in pull request #40, which Kevin closed unmerged.
  const rejected = async () => {
    const world = await delivery({ issue: issueEntry() });
    const dir = worktree(world.checkout);
    const head = change(
      dir,
      'fix.txt',
      'wrong\n',
      'Fix the thing the wrong way',
    );
    git(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
    world.branchPulls([{ sha: head, state: 'closed' }]);
    return { ...world, dir, head };
  };

  /**
   * Rejected commits don't count as delivered, so tf resets the branch to origin/main, deletes the rejected remote branch
   * and starts the agent again, opening no pull request from those commits. After the reset, the agent's new commits are
   * new work and open a new pull request.
   */
  test('A branch whose pull request closed unmerged is reset to main and its agent starts again, and its new commits open a new pull request', async () => {
    const { origin, fixture, dir } = await rejected();
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(12), poll).toBe(1);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(
      git(dir, 'rev-parse', 'origin/main'),
    );
    expect(remoteHead(origin, BRANCH)).toBe('');
    expect(created(loop.sent())).toEqual([]);
    const head = change(dir, 'fix.txt', 'right\n', 'Fix the thing another way');
    writeState(dir, ISSUE_STATE, {
      ...readState(dir, ISSUE_STATE),
      state: 'complete',
    });
    await expect
      .poll(() => created(loop.sent()).length, poll)
      .toBeGreaterThan(0);
    expect(remoteHead(origin, BRANCH)).toBe(head);
    expect(created(loop.sent())[0]).toMatchObject({
      headRefName: BRANCH,
      baseRefName: 'main',
    });
  }, 90_000);

  /** Resetting a rejected branch used to drop every commit on it, including new work never pushed. Only the rejected commits leave (#1518). */
  test("A branch whose pull request closed keeps the agent's undelivered commits through the reset and the next start", async () => {
    const { origin, fixture, dir } = await rejected();
    git(dir, 'push', '-q', 'origin', '--delete', BRANCH);
    git(dir, 'fetch', '-q', '--prune', 'origin');
    change(dir, 'other.txt', 'right\n', 'Fix the thing the right way');
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 3 });
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(12), poll).toBe(1);
    expect(subjects(dir)).toEqual(['Fix the thing the right way']);
    expect(remoteHead(origin, BRANCH)).toBe('');
    expect(created(loop.sent())).toEqual([]);
  }, 90_000);
});

/**
 * The core of tf's Claude Code mod: the pane it opens, how it starts tf's loop, and what it tells the model (#543). The
 * other tf-mod-* specs each cover one feature on top of these.
 */
describe('oversight/tf-mod', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const ringOn = (term: ReturnType<typeof startClaude>, text: string) =>
    expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true });

  /** `a` in the issue view adds .worktrees/issue-91 and sends the agent its task with the issue's URL. */
  test('It starts an agent on the open issue from its start agent button, in a worktree of its own', async ({
    terminal,
  }) => {
    const { log, next } = await wiremockRequests();
    const cwd = await gitRepo();
    const term = startClaude(
      terminal,
      cwd,
      mod,
      { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod') },
      { cols: 160 },
    );
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await ringOn(term, '#91 Open and in review');
    term.write('\r');
    await expectTerminal(term.getByText('start agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    const toAgent = ({ url, body: sent }: { url: string; body: string }) =>
      url.includes('/v1/messages') && sent.includes('Work on issue #91');
    const { body } = await next(toAgent);
    expect(body).toContain(
      'https://github.com/thekevinscott/twilightfactory/issues/91',
    );
    expect(existsSync(path.join(cwd, '.worktrees/issue-91'))).toBe(true);
  }, 60_000);
});

/** tf's loop after a failed GitHub sign-in (#1384). */
describe('reliability/run/sign-in-retry', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  /** The first device-flow sign-in expires and the second succeeds. The issue machines must start then, not only on a first sign-in that worked (#1384). */
  test('A claimed issue gets its agent once sign-in succeeds after a failed first try', async () => {
    const { log } = await wiremockRequests();
    const { GH_TOKEN: _gh, GITHUB_TOKEN: _github, ...outer } = process.env;
    const env = {
      ...outer,
      ...wiremockEnv('run/sign-in-retry', log, ''),
      XDG_CONFIG_HOME: mkdtempSync(path.join(tmpdir(), 'tf-config-')),
      GH_CONFIG_DIR: mkdtempSync(path.join(tmpdir(), 'tf-gh-')),
      TF_REFRESH_MS: '200',
      TF_WATCH_MS: '200',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd: await gitRepo(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    const signedIn = () =>
      requestLog(log).some(
        ({ authorization }) => authorization?.includes('gho_signedin') ?? false,
      );
    await expect.poll(signedIn, { timeout: 20_000, interval: 200 }).toBe(true);
    await expect
      .poll(() => output, { timeout: 10_000, interval: 200 })
      .toMatch(/^agent: start .*"kind":"issue","number":12\b/m);
  }, 40_000);
});

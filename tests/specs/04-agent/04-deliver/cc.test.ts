/** 04-agent/04-deliver, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { expect } from 'vitest';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { opens } from '../../../utils-scheduled-to-be-deleted/pane.ts';
import { BRANCH } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { change } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { delivery as delivery_2 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { git as git_2 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { PR_STATE } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { poll as poll_2 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { readState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { remoteHead } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { runLoop as runLoop_2 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { worktree } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { writeState } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import type { Sent } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';
import { created } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { git as git_3 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { ISSUE_STATE } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { issueEntry } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { moreTicks } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { poll as poll_3 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { sentTo } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { sharedDelivery } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { deliveryCalls } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { git as git_4 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { poll as poll_4 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { chmodSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { renameSync } from 'node:fs';
import { git as git_5 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import { poll as poll_5 } from '../../../utils-scheduled-to-be-deleted/delivery-loop.ts';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach } from 'vitest';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

/** The mod starts no agent on an issue whose commits tf has not pushed yet (#1184). */
describe('agent-lifecycle/tf-mod-agent-undelivered', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * An agent on #91 committed and finished, and tf has not pushed its commit yet. Starting another agent there would
   * hold the commit back again, so the mod starts none and leaves the state file for tf to deliver (#1184).
   */
  test("Starting an agent on an issue with commits tf hasn't pushed starts none", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd, stdio: 'ignore' },
    );
    execFileSync(
      'git',
      [
        '-c',
        'user.name=tf',
        '-c',
        'user.email=tf@example.com',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'fix',
      ],
      { cwd: dir, stdio: 'ignore' },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
    const env = {
      ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'),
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
    await opens(term, 91);
    await expectTerminal(term.getByText('start agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expectTerminal(
      term.getByText(/tf: (?:no )?agent on #91/),
    ).toBeVisible({ timeout: 15_000 });
    await expectTerminal(
      term.getByText('tf: no agent on #91: unpushed commits'),
    ).toBeVisible();
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
      state: 'complete',
      tries: 1,
    });
  }, 60_000);
});

/**
 * A pull request agent that ends with commits is pushed when its state file says so, not on the next loop tick (#1186).
 * Driven through `tf run` with a tick a minute apart, against a bare origin and fixture GitHub, with the spec answering
 * the agent's start as the Claude Code mod would (#2370).
 */
describe('merging/delivery/agent-end', () => {
  /** Marking the state file complete is enough for the commit to reach origin within seconds, so a fix doesn't sit for a minute. */
  test('A pull request agent that finishes with commits is pushed without waiting for the next tick', async () => {
    const { origin, checkout, fixture, openPulls } = await delivery_2();
    const dir = worktree(checkout);
    git_2(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
    openPulls(
      [{ number: 40, ref: BRANCH, sha: git_2(dir, 'rev-parse', 'HEAD') }],
      'CONFLICTING',
    );
    // As CREATE_WORKTREE leaves it, so the first tick starts the agent.
    writeState(dir, PR_STATE, { state: 'not-started', tries: 0 });
    const loop = await runLoop_2(checkout, fixture.dir, {
      refresh: 60_000,
      mod: true,
    });
    await expect.poll(() => loop.starts(40), poll_2).toBe(1);
    expect(readState(dir, PR_STATE)?.state).toBe('working');
    // A real agent works for minutes. The tick that started it prints this line once it watches for the agent's end (#3681).
    // An earlier tick prints it too, so only one after the start counts: before it, tf's start still waits on working (#3764).
    const sinceStart = () =>
      loop.output().slice(loop.output().indexOf('agent: start'));
    await expect
      .poll(sinceStart, poll_2)
      .toMatch(/^watching: agent end of pull request #40$/m);
    const head = change(
      dir,
      'resolve.txt',
      'resolved\n',
      'Resolve the conflict',
    );
    writeState(dir, PR_STATE, {
      ...readState(dir, PR_STATE),
      state: 'complete',
    });
    await expect
      .poll(() => remoteHead(origin, BRANCH), { timeout: 10_000, interval: 50 })
      .toBe(head);
  }, 90_000);
});

/**
 * A branch with no diff from main fixes nothing, so its pull request must not close the issue when it merges (#1436).
 * PR #1367 nearly closed an issue unfixed that way. Driven through `tf run` against a bare origin and fixture GitHub
 * (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/delivery/empty-branch', () => {
  const { delivery, runLoop } = sharedDelivery();

  // Every pull request body tf wrote, whether it opened the pull request or rewrote one, and any close of the issue.
  const bodies = (sent: Sent[]) => [
    ...created(sent).map(({ body }) => body),
    ...sentTo(sent, 'PATCH', '/pulls/40').map(({ body }) => String(body)),
  ];

  const closesIssue = (sent: Sent[]) =>
    bodies(sent).some(body => /\bFixes #12\b/.test(body)) ||
    sentTo(sent, 'PATCH', '/issues/12').some(({ state }) => state === 'closed');

  // The agent's work, pushed and in an open pull request, then undone by a later commit.
  const emptied = (dir: string) => {
    change(
      dir,
      'a.txt',
      'a\n',
      'Fix the thing',
      'The thing now returns early on empty input.',
    );
    git_3(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
    const pushed = git_3(dir, 'rev-parse', 'HEAD');
    git_3(dir, 'revert', '--no-edit', 'HEAD');
    return pushed;
  };

  /** An agent that finds nothing to change may still commit an empty note. That branch must not get a pull request saying `Fixes #12`. */
  test('An issue agent whose branch has no diff from main opens a pull request that leaves the issue open', async () => {
    const { checkout, fixture, branchPulls } = await delivery({
      issue: issueEntry(),
    });
    const dir = worktree(checkout);
    git_3(
      dir,
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'Note that nothing needed fixing',
    );
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => created(loop.sent()).length, poll_3)
      .toBeGreaterThan(0);
    branchPulls([{ sha: git_3(dir, 'rev-parse', 'HEAD') }]);
    expect(created(loop.sent())[0]?.body).toContain('Refs #12');
    expect(closesIssue(loop.sent())).toBe(false);
  }, 90_000);

  /** An agent can revert its own pushed work. Once the branch is empty again, the open pull request's body loses its `Fixes` line. */
  test("An issue agent that empties its branch has `Fixes` dropped from its open pull request's body", async () => {
    const { origin, checkout, fixture, branchPulls } = await delivery({
      issue: issueEntry(),
    });
    const dir = worktree(checkout);
    branchPulls([{ sha: emptied(dir) }]);
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => sentTo(loop.sent(), 'PATCH', '/pulls/40').length, poll_3)
      .toBeGreaterThan(0);
    expect(remoteHead(origin, BRANCH)).toBe(git_3(dir, 'rev-parse', 'HEAD'));
    expect(sentTo(loop.sent(), 'PATCH', '/pulls/40')[0]?.body).toContain(
      'Refs #12',
    );
    expect(closesIssue(loop.sent())).toBe(false);
  }, 90_000);

  /** The same holds when the pull request's own agent empties the branch, since it also rewrites the body of an issue's pull request. */
  test("A pull request agent that empties an issue's branch has `Fixes` dropped from the body", async () => {
    const { origin, checkout, fixture, openPulls } = await delivery();
    const dir = worktree(checkout);
    const pushed = emptied(dir);
    openPulls([{ number: 40, ref: BRANCH, sha: pushed }]);
    writeState(dir, PR_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => sentTo(loop.sent(), 'PATCH', '/pulls/40').length, poll_3)
      .toBeGreaterThan(0);
    expect(remoteHead(origin, BRANCH)).toBe(git_3(dir, 'rev-parse', 'HEAD'));
    expect(sentTo(loop.sent(), 'PATCH', '/pulls/40')[0]?.body).toContain(
      'Refs #12',
    );
    await moreTicks(loop.sent, 2);
    expect(closesIssue(loop.sent())).toBe(false);
  }, 90_000);
});

/**
 * An issue agent's finished commits are pushed and open its pull request (#251, #1188, #1359, #1802). These specs once
 * called tf's delivery code with a fake GitHub; they now drive `tf run` against a bare origin and fixture GitHub, and
 * read what reached the origin and which requests tf sent (#2370). The file's tests share one loop, reset between them
 * (#3677).
 */
describe('merging/delivery/issue-pull-request', () => {
  const { delivery, runLoop } = sharedDelivery();

  /**
   * The pull request targets main from `issue-12`, takes the issue's title, opens ready and says `Fixes #12`, so merging
   * it closes the issue (#1207). Without trains, auto-merge goes on right after (#913). A `red` issue's pull request gets
   * no label (#1808). The models behind the commits go in one `Model:` line, each named once in order (#1359).
   */
  test("An issue agent's commits are pushed and open a pull request that fixes the issue, names its models and has auto-merge on", async () => {
    const { origin, checkout, fixture, branchPulls } = await delivery({
      issue: issueEntry({ labels: ['claim', 'red'] }),
    });
    const dir = worktree(checkout);
    change(
      dir,
      'a.txt',
      'a\n',
      'Fix the thing',
      'Model: anthropic/claude-opus-5-5',
    );
    change(
      dir,
      'b.txt',
      'b\n',
      'Test the thing',
      'Model: anthropic/claude-sonnet-5',
    );
    const head = change(
      dir,
      'c.txt',
      'c\n',
      'Tidy the thing',
      'Model: anthropic/claude-opus-5-5',
    );
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => created(loop.sent()).length, poll_4)
      .toBeGreaterThan(0);
    branchPulls([{ sha: head }]);
    expect(remoteHead(origin, 'issue-12')).toBe(head);
    const [input] = created(loop.sent());
    expect(input).toMatchObject({
      headRefName: 'issue-12',
      baseRefName: 'main',
      title: 'Issue 12',
      draft: false,
    });
    expect(input?.body).toContain('Fixes #12');
    expect(input?.body).toMatch(
      /^Model: anthropic\/claude-opus-5-5, anthropic\/claude-sonnet-5$/m,
    );
    await expect
      .poll(() => deliveryCalls(loop.sent()).slice(0, 3), poll_4)
      .toEqual(['RepositoryId', 'PullRequestCreate', 'EnableAutoMerge']);
    expect(sentTo(loop.sent(), 'POST', '/issues/40/labels')).toEqual([]);
  }, 90_000);

  /**
   * Under trains, a train lands the pull request, so tf opens it ready without auto-merge (#1802, #1864). The loop once
   * never passed the merge setting to delivery, and a pull request landed beside its train, untested with its batch. The
   * whole path runs here: claim, worktree, agent start, the agent's commit, delivery.
   */
  test('Under merge = train, an issue agent that finishes opens a ready pull request that fixes the issue, without auto-merge', async () => {
    const { origin, checkout, fixture, branchPulls } = await delivery({
      merge: 'train',
      issue: issueEntry(),
    });
    const loop = await runLoop(fixture.dir, { mod: true });
    const dir = `${checkout}/.worktrees/issue-12`;
    await expect
      .poll(() => readState(dir, ISSUE_STATE)?.state, poll_4)
      .toBe('working');
    const head = change(dir, 'fix.txt', 'fix\n', 'Fix the thing');
    writeState(dir, ISSUE_STATE, {
      ...readState(dir, ISSUE_STATE),
      state: 'complete',
    });
    await expect
      .poll(() => created(loop.sent()).length, poll_4)
      .toBeGreaterThan(0);
    branchPulls([{ sha: head }]);
    expect(remoteHead(origin, 'issue-12')).toBe(head);
    const [input] = created(loop.sent());
    expect(input).toMatchObject({
      headRefName: 'issue-12',
      baseRefName: 'main',
      draft: false,
    });
    expect(input?.body).toContain('Fixes #12');
    await moreTicks(loop.sent);
    expect(deliveryCalls(loop.sent())).not.toContain('EnableAutoMerge');
    expect(deliveryCalls(loop.sent())).not.toContain('MergePullRequest');
  }, 90_000);

  /** With its pull request open, delivery is a push and a new body, never a second pull request for the same branch (#1188). */
  test("An issue agent's new commits go to its open pull request, whose body is rewritten from the branch", async () => {
    const { origin, checkout, fixture, branchPulls } = await delivery({
      issue: issueEntry(),
    });
    const dir = worktree(checkout);
    const first = change(
      dir,
      'a.txt',
      'a\n',
      'Fix the thing',
      'The thing now returns early on empty input.',
    );
    git_4(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
    branchPulls([{ sha: first }]);
    const head = change(
      dir,
      'b.txt',
      'b\n',
      'Rework the thing',
      'The thing now throws on empty input.',
    );
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => sentTo(loop.sent(), 'PATCH', '/pulls/40').length, poll_4)
      .toBeGreaterThan(0);
    branchPulls([{ sha: head }]);
    expect(remoteHead(origin, 'issue-12')).toBe(head);
    // The summary follows the agent's latest work, not the commit that opened the pull request.
    expect(sentTo(loop.sent(), 'PATCH', '/pulls/40')[0]?.body).toBe(
      'The thing now throws on empty input.\n\nFixes #12',
    );
    await moreTicks(loop.sent);
    expect(created(loop.sent())).toEqual([]);
  }, 90_000);

  const firstBody = async (commits: (dir: string) => void) => {
    const { checkout, fixture, branchPulls } = await delivery({
      issue: issueEntry(),
    });
    const dir = worktree(checkout);
    commits(dir);
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    // biome-ignore lint/suspicious/noMisplacedAssertion: called only from inside tests.
    await expect
      .poll(() => created(loop.sent()).length, poll_4)
      .toBeGreaterThan(0);
    branchPulls([{ sha: git_4(dir, 'rev-parse', 'HEAD') }]);
    return created(loop.sent())[0];
  };

  /** The first commit's body is the pull request's summary, ahead of the subjects it would otherwise repeat (#251). */
  test("A new pull request's body opens with the first commit's body", async () => {
    const input = await firstBody(dir => {
      change(
        dir,
        'a.txt',
        'a\n',
        'Fix the thing',
        'The thing crashed on empty input, so it now returns early.',
      );
      git_4(
        dir,
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'Tidy the thing',
        '-m',
        'A later body.',
      );
    });
    expect(input?.body).toBe(
      'The thing crashed on empty input, so it now returns early.\n\nFixes #12',
    );
  }, 90_000);

  /**
   * No pull request waits on Kevin, so one whose commit still says it needs his approval opens ready like any other, and
   * the approval line never reaches its body (#1207).
   */
  test("A commit's approval line stays out of the pull request, which opens ready", async () => {
    const input = await firstBody(dir => {
      change(
        dir,
        'a.txt',
        'a\n',
        'Add a state',
        'Agents wait on review now.',
        "Needs Kevin's approval: changes the state machine",
      );
    });
    expect(input?.draft).toBe(false);
    expect(input?.body).toBe('Agents wait on review now.\n\nFixes #12');
  }, 90_000);

  const readme = (lines: string[]) =>
    [
      '# Issue',
      '',
      '```mermaid',
      'flowchart TD',
      ...lines.map(line => `    ${line}`),
      '```',
      '',
    ].join('\n');

  /** A pull request that changes a machine carries its diagram, Before and After, with what changed colored (#867, #1207). */
  test("A pull request that changes a machine's diagram carries it Before and After", async () => {
    const file = 'packages/state-machines/issue/README.md';
    const old = [
      'T[Tick] --> C{Closed?}',
      'C -- yes --> X[CLOSE]',
      'C -- no --> O[OLD]',
    ];
    const { checkout, fixture, branchPulls } = await delivery({
      issue: issueEntry(),
    });
    change(checkout, file, readme(old), 'Document the issue machine');
    git_4(checkout, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    git_4(checkout, 'fetch', '-q', 'origin');
    const dir = worktree(checkout);
    const head = change(
      dir,
      file,
      readme([
        'T[Tick] --> C{Closed?}',
        'C -- yes --> X[CLOSE]',
        'C -- no --> W[WAIT]',
      ]),
      'Wait on an open issue',
    );
    writeState(dir, ISSUE_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => created(loop.sent()).length, poll_4)
      .toBeGreaterThan(0);
    branchPulls([{ sha: head }]);
    const body = created(loop.sent())[0]?.body ?? '';
    const before = readme(old).split('```mermaid')[1]?.split('```')[0];
    expect(body).toContain(`### Before\n\n\`\`\`mermaid${before}\`\`\``);
    expect(body).toContain('### After');
    expect(body).toContain('C -- no --> W[WAIT]');
    expect(body).toContain(
      'classDef changed fill:#fde047,stroke:#a16207,color:#000',
    );
    expect(body).toContain('class W changed');
    expect(body).toContain('linkStyle 2 stroke:#eab308,stroke-width:3px');
    expect(body).not.toContain('linkStyle 0 ');
    expect(body).not.toContain('linkStyle 1 ');
    expect(body).toMatch(/Removed:.*O\[OLD\]/s);
    expect(body).toMatch(/Removed:.*C -- no --> O/s);
    expect(body).toContain('Fixes #12');
  }, 90_000);

  /**
   * An issue agent keeps its state file, so a push that goes through must drop the reason an earlier push was refused
   * (#1383). Otherwise the next restart sends the agent after a refusal that no longer applies.
   */
  test('A delivered push drops the old refusal from the state file', async () => {
    const { checkout, fixture, branchPulls } = await delivery({
      issue: issueEntry(),
    });
    const dir = worktree(checkout);
    const head = change(dir, 'a.txt', 'a\n', 'Fix the thing');
    writeState(dir, ISSUE_STATE, {
      state: 'complete',
      tries: 1,
      refused: 'lint: tab.ts is unformatted',
    });
    const loop = await runLoop(fixture.dir);
    await expect
      .poll(() => created(loop.sent()).length, poll_4)
      .toBeGreaterThan(0);
    branchPulls([{ sha: head }]);
    await expect
      .poll(() => readState(dir, ISSUE_STATE), poll_4)
      .toEqual({ state: 'complete', tries: 1 });
  }, 90_000);
});

/**
 * How tf pushes a pull request agent's commits when the remote branch moved, conflicts, or refuses the push (#1038,
 * #1040, #1042, #1271, #1534, #1536). No commit is lost and nobody else's work is force-pushed over. Driven through `tf
 * run` on pull request #40 from issue-12, against a bare origin and fixture GitHub, with the spec answering agent
 * starts as the Claude Code mod would (#2370). The file's tests share one loop, reset between them (#3677).
 */
describe('merging/delivery/push', () => {
  const { delivery, runLoop } = sharedDelivery();

  // The agent's first commit, pushed, with pull request #40 open on it.
  const pushedOnce = async (
    message = 'Keep a tab picked while the issue loads',
  ) => {
    const world = await delivery();
    const dir = worktree(world.checkout);
    const pushed = change(dir, 'tab.ts', 'keep the tab\n', message);
    git_5(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
    world.openPulls([{ number: 40, ref: BRANCH, sha: pushed }]);
    return { ...world, dir };
  };

  // Someone else's commit on the remote branch, which the agent's worktree hasn't fetched.
  const theirs = (
    checkout: string,
    origin: string,
    file: string,
    text: string,
  ) => {
    const other = path.join(path.dirname(checkout), 'other');
    git_5(path.dirname(checkout), 'clone', '-q', '-b', BRANCH, origin, other);
    change(other, file, text, 'Their change');
    git_5(other, 'push', '-q', 'origin', BRANCH);
    return git_5(other, 'rev-parse', 'HEAD');
  };

  const hook = (checkout: string, script: string) => {
    const file = path.join(checkout, '.git', 'hooks', 'pre-push');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
  };

  const subjects = (origin: string) =>
    git_5(origin, 'log', '--format=%s', BRANCH);

  /** An agent that amends a pushed commit diverges from its own remote branch. tf merges it in, so the new commit still lands (#1038). */
  test("A pull request agent's commits land after it rewrote a pushed commit", async () => {
    const { origin, fixture, dir } = await pushedOnce();
    git_5(
      dir,
      'commit',
      '-q',
      '--amend',
      '-m',
      'Keep a tab picked while the detail loads',
    );
    change(dir, 'fix.ts', 'the fix\n', 'Fix main');
    writeState(dir, PR_STATE, { state: 'complete', tries: 1 });
    await runLoop(fixture.dir);
    await expect.poll(() => subjects(origin), poll_5).toContain('Fix main');
    expect(remoteHead(origin, BRANCH)).toBe(git_5(dir, 'rev-parse', 'HEAD'));
  }, 90_000);

  /** Someone else's push to the branch survives tf's delivery: tf merges it in and never force-pushes over it (#1038). */
  test("A pull request agent's delivery keeps commits others pushed to its branch", async () => {
    const { origin, checkout, fixture, dir } = await pushedOnce();
    theirs(checkout, origin, 'other.ts', 'theirs\n');
    change(dir, 'fix.ts', 'the fix\n', 'Fix main');
    writeState(dir, PR_STATE, { state: 'complete', tries: 1 });
    await runLoop(fixture.dir);
    await expect.poll(() => subjects(origin), poll_5).toContain('Fix main');
    expect(subjects(origin)).toContain('Their change');
  }, 90_000);

  // The agent's next commit edits the line someone else changed on the remote branch.
  const conflicting = async (tries: number) => {
    const world = await pushedOnce('Keep a tab picked');
    const their = theirs(world.checkout, world.origin, 'tab.ts', 'theirs\n');
    change(world.dir, 'tab.ts', 'mine\n', 'My change');
    writeState(world.dir, PR_STATE, { state: 'complete', tries });
    return { ...world, their };
  };

  /**
   * A rejected push whose merge of the remote branch conflicted retried every tick, forever (#1040). tf aborts the merge,
   * so the worktree is clean, and starts the agent again to redo its work on top of the remote branch. Their commit stays
   * the remote branch's head.
   */
  test('A push whose merge of the remote branch conflicts starts the agent again on a clean worktree', async () => {
    const { origin, fixture, dir, their } = await conflicting(1);
    const mine = git_5(dir, 'rev-parse', 'HEAD');
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(40), poll_5).toBe(1);
    // DELIVER set the try count back to not-started at 1, and the start counted the second try.
    expect(readState(dir, PR_STATE)).toMatchObject({
      state: 'working',
      tries: 2,
    });
    expect(
      existsSync(
        path.join(git_5(dir, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'),
      ),
    ).toBe(false);
    expect(git_5(dir, 'rev-parse', 'HEAD')).toBe(mine);
    expect(remoteHead(origin, BRANCH)).toBe(their);
  }, 90_000);

  /**
   * An agent that couldn't resolve a conflict was restarted with no cap (#1042). After three tries tf resets the worktree
   * to the remote branch, dropping the commits that keep conflicting, and starts the agent from there. Nothing is posted.
   */
  test('After three tries on a conflicting push, tf resets the worktree to the remote branch and starts the agent again', async () => {
    const { origin, fixture, dir, their } = await conflicting(3);
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(40), poll_5).toBe(1);
    expect(readState(dir, PR_STATE)).toMatchObject({
      state: 'working',
      tries: 4,
    });
    expect(git_5(dir, 'rev-parse', 'HEAD')).toBe(their);
    expect(remoteHead(origin, BRANCH)).toBe(their);
    expect(sentTo(loop.sent(), 'POST', '/issues/40/comments')).toEqual([]);
  }, 90_000);

  /**
   * At six tries tf resets the worktree and gives up on the agent, without a comment or a label. A stuck agent ends
   * quietly instead of pinging Kevin (#1042, #1463).
   */
  test('After six tries on a conflicting push, tf resets the worktree and stops starting the agent, without asking Kevin', async () => {
    const { origin, fixture, dir, their } = await conflicting(6);
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect
      .poll(() => readState(dir, PR_STATE), poll_5)
      .toEqual({ state: 'complete', tries: 6, finished: true });
    expect(git_5(dir, 'rev-parse', 'HEAD')).toBe(their);
    expect(remoteHead(origin, BRANCH)).toBe(their);
    await moreTicks(loop.sent);
    expect(loop.starts(40)).toBe(0);
    expect(sentTo(loop.sent(), 'POST', '/issues/40/comments')).toEqual([]);
    expect(sentTo(loop.sent(), 'POST', '/issues/40/labels')).toEqual([]);
  }, 90_000);

  /**
   * A push refused for any reason but a conflict, such as a pre-push hook, failed on every tick and never told the agent
   * (#1271). tf now starts the agent again, and its task carries the hook's output so it can fix what was rejected.
   */
  test("A refused push starts the agent again with the refusal's reason in its task", async () => {
    const { checkout, fixture, dir } = await pushedOnce();
    change(dir, 'tab.ts', 'mine\n', 'My change');
    hook(checkout, 'echo "lint: tab.ts is unformatted" >&2\nexit 1');
    writeState(dir, PR_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect.poll(() => loop.starts(40), poll_5).toBe(1);
    expect(readState(dir, PR_STATE)).toMatchObject({
      state: 'working',
      tries: 2,
    });
    expect(await loop.prompt(40)).toContain('lint: tab.ts is unformatted');
  }, 90_000);

  /**
   * tf's push was refused on a stale expected remote value, though origin already held the commit it pushed (#1534). The
   * agent tf started found nothing to do. Now that push counts as delivered and starts no agent.
   */
  test('A refused push whose commit already landed is delivered and starts no agent', async () => {
    const { origin, checkout, fixture, dir } = await pushedOnce();
    const head = change(dir, 'tab.ts', 'mine\n', 'My change');
    // Another push of the same commit lands first, so this one's expected remote value is stale.
    hook(
      checkout,
      `git push -q --no-verify origin HEAD:refs/heads/${BRANCH} >/dev/null 2>&1\necho "cannot lock ref: is at the commit but expected an older one" >&2\nexit 1`,
    );
    writeState(dir, PR_STATE, { state: 'complete', tries: 1 });
    const loop = await runLoop(fixture.dir, { mod: true });
    await expect
      .poll(() => existsSync(path.join(dir, PR_STATE)), poll_5)
      .toBe(false);
    expect(remoteHead(origin, BRANCH)).toBe(head);
    await moreTicks(loop.sent);
    expect(loop.starts(40)).toBe(0);
  }, 90_000);

  /**
   * A push that never reached the remote is not a refusal (#1536). Taken for one, the agent would start again and, after
   * three tries, have its worktree reset. tf fails the tick instead and changes nothing.
   */
  test("An offline push keeps the agent's commits and its try count", async () => {
    const { origin, fixture, dir } = await pushedOnce();
    const head = change(dir, 'tab.ts', 'mine\n', 'My change');
    // Gone, but at the same URL, so tf still reads its repo from the remote.
    renameSync(origin, `${origin}.gone`);
    writeState(dir, PR_STATE, { state: 'complete', tries: 3 });
    const state = readFileSync(path.join(dir, PR_STATE), 'utf8');
    const loop = await runLoop(fixture.dir, { mod: true });
    // DELIVER reads whether the pull request merged before it pushes.
    await expect
      .poll(() => sentTo(loop.sent(), 'GET', '/pulls/40').length, poll_5)
      .toBeGreaterThan(0);
    await moreTicks(loop.sent, 3);
    expect(readFileSync(path.join(dir, PR_STATE), 'utf8')).toBe(state);
    expect(git_5(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(loop.starts(40)).toBe(0);
  }, 90_000);
});

/**
 * Delivery when a pull request's agent and its issue share a worktree (#1768). Run through `tf run` on a repo whose origin
 * is a local bare repo, under a path GitHub's name still reads from, so tf's push lands where the spec can read it (#2370).
 */
describe('merging/shared-worktree-delivery', () => {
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

  const write = (file: string, body: unknown) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  };

  const fixture = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-shared-delivery-'));
    const answers: Record<string, unknown> = {
      [`${API}/issues.json`]: [
        {
          number: 12,
          node_id: 'I_12',
          title: 'Issue 12',
          body: '',
          html_url:
            'https://github.com/thekevinscott/twilightfactory/issues/12',
          state: 'open',
          user: { login: 'kevin' },
          labels: [{ name: 'claim' }, { name: 'red' }],
          comments: 0,
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-11-01T00:00:00Z',
          closed_at: null,
        },
      ],
      [`${API}/pulls.json`]: [
        {
          number: 40,
          node_id: 'PR_40',
          title: 'Pull request 40',
          body: null,
          head: { ref: 'issue-12', sha: 'abc' },
          base: { ref: 'main' },
          html_url: 'https://github.com/thekevinscott/twilightfactory/pull/40',
          draft: false,
          user: { login: 'thekevinbot' },
          auto_merge: null,
          labels: [],
          created_at: '2020-01-01T00:00:00Z',
          updated_at: '2020-01-01T00:00:00Z',
        },
      ],
      [`${API}/issues/12/comments.json`]: [],
      [`${API}/issues/40/comments.json`]: [],
      [`${API}/pulls/40.json`]: { mergeable_state: 'blocked' },
      [`${API}/actions/workflows/tests.yml/runs.json`]: {
        total_count: 0,
        workflow_runs: [],
      },
      'api.github.com/graphql.json': { data: {} },
      'api.github.com/graphql#Conflicts.json': {
        data: {
          repository: {
            pullRequests: { nodes: [{ number: 40, mergeable: 'MERGEABLE' }] },
          },
        },
      },
    };
    for (const [file, answer] of Object.entries(answers)) {
      write(path.join(dir, file), answer);
    }
    return dir;
  };

  // A checkout whose origin is a bare repo at `.../github.com/thekevinscott/twilightfactory.git`, with the issue's worktree
  // pushed and one commit ahead of origin.
  const checkout = async () => {
    const root = await buildCheckout();
    return {
      cwd: path.join(root, 'checkout'),
      origin: path.join(
        root,
        'github.com',
        'thekevinscott',
        'twilightfactory.git',
      ),
    };
  };

  const buildCheckout = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tf-shared-delivery-'));
    const origin = path.join(
      root,
      'github.com',
      'thekevinscott',
      'twilightfactory.git',
    );
    const cwd = path.join(root, 'checkout');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', cwd);
    git(cwd, 'remote', 'add', 'origin', origin);
    git(cwd, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(cwd, 'push', '-q', 'origin', 'main');
    git(cwd, 'fetch', '-q', 'origin');
    const dir = path.join(cwd, '.worktrees', 'issue-12');
    git(cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-12');
    git(dir, 'push', '-q', '-u', 'origin', 'issue-12');
    write(path.join(dir, 'change.txt'), 'change\n');
    git(dir, 'add', 'change.txt');
    git(dir, 'commit', '-q', '-m', 'Fix the failing spec');
    return root;
  };

  const conflictQueries = (log: string) =>
    (requestLog(log) as { url: string; body: unknown }[]).filter(
      ({ url, body }) =>
        url.endsWith('/graphql') && String(body).includes('query Conflicts'),
    ).length;

  const poll = { timeout: 30_000, interval: 50 };

  /**
   * The issue's machine once pushed the PR agent's commits, so the PR's machine found none and posted "The agent finished with no
   * commits". Now the issue side pushes nothing, and the PR's machine delivers its own agent's commits without a comment (#1768).
   */
  test("A pull request agent's finished commits are pushed by its own machine, which posts no comment", async () => {
    const { cwd, origin } = await checkout();
    const dir = path.join(cwd, '.worktrees', 'issue-12');
    write(path.join(dir, '.state/.gitignore'), '*\n');
    write(path.join(dir, '.state/agent/agent.json'), {
      state: 'complete',
      tries: 1,
    });
    write(path.join(dir, '.state/pr/agent.json'), {
      state: 'complete',
      tries: 1,
    });

    const { log } = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture(), log, 'gho_shared_delivery'),

      TF_WATCH_MS: '200',
      TF_REFRESH_MS: '200',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    children.push(
      spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env, stdio: 'ignore' }),
    );
    await expect
      .poll(() => git(origin, 'log', '-1', '--format=%s', 'issue-12'), poll)
      .toBe('Fix the failing spec');
    // Two more ticks, so a comment the pull request's machine would post after the push has had its chance.
    const after = conflictQueries(log);
    await expect
      .poll(() => conflictQueries(log), poll)
      .toBeGreaterThan(after + 1);
    expect(
      (requestLog(log) as { method: string; url: string }[]).filter(
        ({ method, url }) =>
          method === 'POST' && /\/issues\/(?:12|40)\/comments/.test(url),
      ),
    ).toEqual([]);
  }, 60_000);
});

/** An issue row shows delivering between an agent's finish and its pull request (#1316). */
describe('oversight/tf-mod-delivering', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * #91's agent finished with a commit and tf has not opened its pull request yet. The row says so, rather than showing
   * neither an agent nor a pull request (#1316).
   */
  test('An issue whose finished agent left commits with no pull request yet shows delivering', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd, stdio: 'ignore' },
    );
    execFileSync(
      'git',
      [
        '-c',
        'user.name=tf',
        '-c',
        'user.email=tf@example.com',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'fix',
      ],
      { cwd: dir, stdio: 'ignore' },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
    const env = {
      ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(
      term.getByText(/#91 Open and in review.*delivering/),
    ).toBeVisible({ timeout: 15_000 });
  }, 60_000);
});

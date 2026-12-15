/** 04-agent/03-start-agent, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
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
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { vi } from 'vitest';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { loopJournal } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { specRepo } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { cpSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { onTestFinished } from 'vitest';
import { opens } from '../../../utils-scheduled-to-be-deleted/pane.ts';
import { globSync } from 'node:fs';
import { systemdEnv } from '../../../utils-scheduled-to-be-deleted/user-manager.ts';
import { loopUnit } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { modTicks } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { utimesSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { symlinkSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { afterEach } from 'vitest';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

/**
 * Re-claiming an issue whose agent finished must start a new agent. Only a change on the target does that, and a comment is one
 * (#1164). With no complete label, the agent's state file says it finished (#1463). Driven through `tf claim` (#2370).
 */
describe('agent-lifecycle/claim', () => {
  // tf counts a comment as a change on its target unless it carries tf's own marker.
  const TF_MARKER = '<!-- tf:';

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

  /** The comment counts as a change on the issue, so tf sees a new last change and starts a fresh agent. */
  test('Claiming an issue its agent finished comments on it, so tf starts a new agent', async () => {
    const comments = await claimWith('claim/issue', {
      state: 'complete',
      tries: 1,
      finished: true,
    });
    expect(comments.map(({ target }) => target)).toEqual(['12/comments']);
    expect(comments[0]?.body).not.toContain(TF_MARKER);
  }, 60_000);
});

/**
 * A subagent the session started itself, then tf took over, still marks its issue's worktree done (#1990).
 *
 * A subagent named `issue #91` that the session started on its own works in the session's folder, not the issue's
 * worktree. tf's start request takes it over, and when it answers, the worktree's state file must say complete, or tf
 * never delivers its commits.
 */
describe('agent-lifecycle/tf-mod-adopted-agent', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /** Takes over a running `issue #91` subagent with a start request, then checks the worktree's state file once it answers (#1990). */
  test("A start request that takes over a running subagent marks the worktree's state file complete when it answers", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({
        permissions: { defaultMode: 'default', allow: ['Bash(node:*)'] },
      }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const journal = loopJournal(repo);
    // The model starts a background subagent named `issue #91`; it and the session each wait for a `release` file, then answer.
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/adopted-agent', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({
      timeout: 20_000,
    });
    term.submit('work on #91');
    const messages = () =>
      requestLog(log).filter(({ url }) => url.includes('/v1/messages'));
    await vi.waitFor(
      () => expect(messages().length).toBeGreaterThanOrEqual(3),
      { timeout: 20_000 },
    );
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`,
    );
    const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
    await vi.waitFor(
      () =>
        expect(readState()).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 10_000 },
    );
    // Both commands run until the takeover has happened, then answer (#2748).
    for (const folder of [cwd, dir]) {
      writeFileSync(path.join(folder, 'release'), '');
    }
    await vi.waitFor(
      () => expect(readState()).toMatchObject({ state: 'complete', tries: 1 }),
      { timeout: 20_000 },
    );
  }, 60_000);
});

/**
 * The a key starts an agent in any repository, not only in twilightfactory (#1330).
 */
describe('agent-lifecycle/tf-mod-agent-any-repo', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * The tf-worker agent type lived only in twilightfactory's .claude/agents, so in any other repository `a` started
   * nothing. The mod brings the agent type itself (#1330).
   */
  test('a starts a tf-worker in a repository with no agent types of its own', async ({
    terminal,
  }) => {
    const { log, next } = await wiremockRequests();
    const cwd = await gitRepo();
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
    term.write('a');
    await expectTerminal(
      term.getByText(/tf: (?:no )?agent on #91/),
    ).toBeVisible({ timeout: 15_000 });
    expect(
      term.getByText('tf: no agent on #91').cells.length,
      'the pane says no agent started',
    ).toBe(0);
    const request = await next(
      ({ url, body }) =>
        url.includes('/v1/messages') && body.includes('Work on issue #91'),
    );
    expect(request.body).toContain(
      "You are one of twilight factory's (tf's) agents.",
    );
  }, 60_000);
});

/**
 * When an agent ends, tf stops every process it left running from its worktree, so nothing an agent started outlives
 * it and holds memory on the box: ten `tf run` loops from one agent's experiments ran for hours after it finished
 * (#3701).
 */
describe('agent-lifecycle/tf-mod-agent-end-processes', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  // A detached process that idles until it is stopped, and whether it has exited.
  const idler = (cwd: string, ...args: string[]) => {
    const child: ChildProcess = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)', ...args],
      { cwd, detached: true, stdio: 'ignore' },
    );
    let exited = false;
    child.on('exit', () => {
      exited = true;
    });
    onTestFinished(() => {
      if (!exited) {
        child.kill('SIGKILL');
      }
    });
    return { exited: () => exited };
  };

  /**
   * One process runs in the worktree and one was started from a script in it while running elsewhere, the way the
   * leftover loops ran from `/tmp`. Both stop once the agent answers; a process with nothing to do with the worktree
   * keeps running.
   */
  test("An agent's end stops the processes it left running from its worktree, and only those", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'tf-elsewhere-'));
    const inWorktree = idler(dir);
    const fromWorktree = idler(
      elsewhere,
      path.join(dir, 'packages/twilight-factory/dist/cli.js'),
      'run',
    );
    const unrelated = idler(elsewhere);
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-request', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    startClaude(terminal, cwd, mod, env, { cols: 160 });
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile, seen: '2026-12-01T00:00:00Z' })}`,
    );
    await vi.waitFor(
      () =>
        expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
          state: 'complete',
        }),
      { timeout: 20_000 },
    );
    await vi.waitFor(
      () =>
        expect({
          inWorktree: inWorktree.exited(),
          fromWorktree: fromWorktree.exited(),
        }).toEqual({ inWorktree: true, fromWorktree: true }),
      {
        timeout: 10_000,
      },
    );
    expect(unrelated.exited()).toBe(false);
  }, 60_000);
});

/**
 * Starting an agent reuses an issue's worktree left by an earlier start (#941).
 */
describe('agent-lifecycle/tf-mod-agent-existing-worktree', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /** An earlier start left .worktrees/issue-91 and branch issue-91 behind, with no agent in it; the new agent starts there instead of failing (#941). */
  test('Starting an agent on an issue whose worktree already exists starts it there', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    execFileSync(
      'git',
      [
        'worktree',
        'add',
        '-q',
        path.join(cwd, '.worktrees/issue-91'),
        '-b',
        'issue-91',
        'origin/main',
      ],
      { cwd, stdio: 'ignore' },
    );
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
    await expectTerminal(term.getByText('tf: agent on #91')).toBeVisible();
  }, 60_000);
});

/**
 * How tf decides an issue's agent is still alive: by its subagent's transcript, not the session's agent list (#1056, #1060).
 */
describe('agent-lifecycle/tf-mod-agent-gone', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  /**
   * "Agent process alive?" follows the subagent's own transcript. A quiet transcript drops the pid so tf restarts the agent;
   * a fresh one keeps it, whether or not the session lists the subagent (#1056, #1060).
   */
  test("A working state file loses its pid once its subagent's transcript is quiet past TF_HUNG_MS, and keeps it while the transcript is fresh, listed or not", async ({
    terminal,
  }) => {
    const { log, next } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const worktree = (issue: number) => {
      const dir = path.join(cwd, `.worktrees/issue-${issue}`);
      execFileSync(
        'git',
        ['worktree', 'add', '-q', dir, '-b', `issue-${issue}`, 'origin/main'],
        { cwd },
      );
      const stateFile = path.join(dir, '.state/agent/agent.json');
      mkdirSync(path.dirname(stateFile), { recursive: true });
      writeFileSync(
        stateFile,
        JSON.stringify({ state: 'not-started', tries: 1 }),
      );
      return {
        dir,
        stateFile,
        readState: () => JSON.parse(readFileSync(stateFile, 'utf8')),
      };
    };
    const live = worktree(91);
    const quiet = worktree(92);
    const fresh = worktree(93);
    const journal = loopJournal(repo);
    // The fixture's model has the agent list files once, then never answers, so the agent stays live through the spec. A shell command would need a permission check that can ask under load (#2046).
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-request-stop', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    startClaude(terminal, cwd, mod, env, { cols: 160 });
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir: live.dir, stateFile: live.stateFile })}`,
    );
    await next(
      ({ url, body }) =>
        url.includes('/v1/messages') && body.includes('Work on issue #91'),
    );
    await vi.waitFor(
      () =>
        expect(live.readState()).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 20_000 },
    );
    const { pid, agent } = live.readState();
    // The session keeps its subagents' transcripts beside each other; these two are of subagents it never ran.
    const transcript = await vi.waitFor(
      () => {
        const [found] = globSync(
          path.join(
            tmpdir(),
            `tf-claude-config-*/projects/*/*/subagents/agent-${agent}.jsonl`,
          ),
        );
        if (!found) {
          throw new Error(`no transcript for ${agent}`);
        }
        return found;
      },
      { timeout: 20_000 },
    );
    writeFileSync(
      quiet.stateFile,
      JSON.stringify({ state: 'working', tries: 1, pid, agent: 'aquiet' }),
    );
    writeFileSync(
      fresh.stateFile,
      JSON.stringify({ state: 'working', tries: 1, pid, agent: 'afresh' }),
    );
    const subagent = (id: string, dir: string, number: number, at: number) => {
      const subagents = path.dirname(transcript);
      writeFileSync(
        path.join(subagents, `agent-${id}.meta.json`),
        JSON.stringify({
          agentType: 'tf-worker',
          cwd: dir,
          description: `issue #${number}`,
        }),
      );
      writeFileSync(
        path.join(subagents, `agent-${id}.jsonl`),
        `${JSON.stringify({ type: 'user', agentId: id, timestamp: new Date(at).toISOString() })}\n`,
      );
    };
    subagent('aquiet', quiet.dir, 92, Date.now() - 60 * 60_000);
    subagent('afresh', fresh.dir, 93, Date.now());
    await vi.waitFor(
      () => {
        const state = quiet.readState();
        expect(state).toMatchObject({
          state: 'working',
          tries: 1,
          agent: 'aquiet',
        });
        expect(state.pid).toBeUndefined();
      },
      { timeout: 20_000 },
    );
    expect(fresh.readState()).toMatchObject({
      state: 'working',
      tries: 1,
      pid,
      agent: 'afresh',
    });
    expect(live.readState()).toMatchObject({ state: 'working', pid, agent });
  }, 60_000);
});

/**
 * The a key treats a finished agent named for an issue as no agent on it (#1276).
 */
describe('agent-lifecycle/tf-mod-agent-key-finished', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * A finished agent named for the issue is no agent on it, for the a key as for the pane. The fake model starts
   * an agent described as `issue #91`, and every later request ends its turn, so that agent finishes (#1276).
   */
  test('a on an issue whose only agent has finished starts a new one', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    mkdirSync(path.join(cwd, '.claude'));
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({
        permissions: {
          defaultMode: 'default',
          allow: ['Agent', 'Bash(node:*)'],
        },
      }),
    );
    const env = {
      ...wiremockEnv('tf-mod/issue-agent-done', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.submit('start an agent on 91');
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('x close')).toBeVisible({
      timeout: 15_000,
    });
    await opens(term, 91);
    await expectTerminal(term.getByText('agent · completed')).toBeVisible({
      timeout: 20_000,
    });
    await expectTerminal(term.getByText('start agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expectTerminal(
      term.getByText(/tf: (?:no )?agent (?:already )?on #91/),
    ).toBeVisible({ timeout: 15_000 });
    await expectTerminal(term.getByText('tf: agent on #91')).toBeVisible();
  }, 60_000);
});

/**
 * The a key starts its agent as a tf-worker, with tf's brief and guard (#1187).
 */
describe('agent-lifecycle/tf-mod-agent-key-worker', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  /** The agent a started ran as general-purpose, so it never got tf-worker's brief or its guard (#1187). */
  test("a on an issue's row starts the agent as a tf-worker", async ({
    terminal,
  }) => {
    const { log, next } = await wiremockRequests();
    const cwd = await gitRepo();
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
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
    term.write('a');
    const request = await next(
      ({ url, body }) =>
        url.includes('/v1/messages') && body.includes('Work on issue #91'),
    );
    expect(request.body).toContain(
      "You are one of twilight factory's (tf's) agents.",
    );
  }, 60_000);
});

/**
 * Where the reason for a refused agent start goes: tf state --json, not the pane (#1293).
 */
describe('agent-lifecycle/tf-mod-agent-refusal-state', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * A refused start kept its reason only in Claude Code's debug log. `tf state --json` now carries the last
   * refusal's kind and text on the issue, while the pane still draws only a fixed label (#1293, #835).
   */
  test("A refused agent start's reason is in tf state --json and not in the pane", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    mkdirSync(path.join(cwd, '.claude'));
    const deny = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'no agents here',
      },
    };
    const hooks = {
      PreToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            { type: 'command', command: `echo '${JSON.stringify(deny)}'` },
          ],
        },
      ],
    };
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({
        permissions: {
          defaultMode: 'default',
          allow: ['Agent', 'Bash(node:*)'],
        },
        hooks,
      }),
    );
    const runtime = systemdEnv().XDG_RUNTIME_DIR;
    const env = {
      ...wiremockEnv('tf-mod/issue-agent-done', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      XDG_RUNTIME_DIR: runtime,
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
    const refusal = async () => {
      const { stdout } = await promisify(execFile)(
        cli[0],
        [...cli.slice(1), 'state', '--json'],
        { cwd, env: { ...process.env, ...env }, encoding: 'utf8' },
      );
      return JSON.parse(stdout).issues.find(
        ({ number }: { number: number }) => number === 91,
      )?.refusal;
    };
    await expect.poll(refusal, { timeout: 15_000 }).toMatchObject({
      kind: expect.any(String),
      text: expect.stringContaining('no agents here'),
    });
    await expectTerminal(term.getByText('no agents here')).notToBeVisible();
  }, 60_000);
});

/** A start request from tf's loop that Claude Code refuses shows a fixed label on the pane (#1294). */
describe('agent-lifecycle/tf-mod-agent-request-denied', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * A start the loop asks for that Claude Code refuses shows the same fixed label as the a key's (#1285), never the
   * hook's own text (#835, #1294).
   */
  test('A refused start request shows why on the pane', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    const deny = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'no agents here',
      },
    };
    const hooks = {
      PreToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            { type: 'command', command: `echo '${JSON.stringify(deny)}'` },
          ],
        },
      ],
    };
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({
        permissions: {
          defaultMode: 'default',
          allow: ['Agent', 'Bash(node:*)'],
        },
        hooks,
      }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-request', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`,
    );
    await expectTerminal(
      term.getByText(
        'tf: no agent on #91: a hook or permission rule refused it',
      ),
    ).toBeVisible({ timeout: 20_000 });
    await expectTerminal(term.getByText('no agents here')).notToBeVisible();
  }, 60_000);
});

/**
 * tf's loop writes START_AGENT and STOP_AGENT to its journal; the mod carries them out with a tf-worker subagent and
 * writes the agent's state file from the subagent's lifecycle. The request names the issue; the mod fetches the prompt
 * with `tf prompt` (#805, #817).
 */
describe('agent-lifecycle/tf-mod-agent-requests', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  interface Request {
    url: string;
    body: string;
  }

  const isAgent = ({ url, body }: Request) =>
    url.includes('/v1/messages') && body.includes('Work on issue #91');

  // A repo with the tf-worker agent type and an issue worktree whose state file tf's CREATE_WORKTREE wrote. The journal
  // is a stand-in loop unit the spec writes to, so it can write a line at any time.
  const start = async (
    terminal: Parameters<typeof startClaude>[0],
    fixture: string,
  ) => {
    const requests = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv(fixture, requests.log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    startClaude(terminal, cwd, mod, env, { cols: 160 });
    const request = {
      kind: 'issue',
      number: 91,
      dir,
      stateFile,
      seen: '2026-12-01T00:00:00Z',
    };
    await journal.write(`agent: start ${JSON.stringify(request)}`);
    const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
    return { ...requests, journal, readState };
  };

  /**
   * The subagent gets the issue's title, body and tf-worker's brief, and its answer is what marks the state file
   * complete, so tf can deliver.
   */
  test('A start request runs a tf-worker subagent on the prompt and marks the state file complete when it answers', async ({
    terminal,
  }) => {
    const { next, readState } = await start(terminal, 'tf-mod/agent-request');
    const { body } = await next(isAgent);
    expect(body).toContain('Work on issue #91: Fix the thing');
    expect(body).toContain('The widget breaks on empty input.');
    // tf-worker's brief, which holds the machine's contract.
    expect(body).toContain('comment.md');
    await vi.waitFor(
      () =>
        expect(readState()).toMatchObject({
          state: 'complete',
          tries: 1,
          seen: '2026-12-01T00:00:00Z',
        }),
      { timeout: 20_000 },
    );
  }, 60_000);
});

/** How a tf agent is named in Claude Code's own agent list (#1719). */
describe('agent-lifecycle/tf-mod-agent-row-name', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * Claude Code's agent list showed every tf agent by its type, `tf:tf-worker`, so nothing said which issue it was on.
   * The fixture's model never answers the agent, so it is still in the list while the spec looks (#1719, #2046).
   */
  test("An agent tf starts on an issue shows in Claude Code's agent list as issue #N, not tf:tf-worker", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-shown-at-once', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({
      timeout: 20_000,
    });
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );

    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`,
    );
    // The row under the prompt, with its time and tokens columns.
    await expectTerminal(term.getByText(/◯ .*issue #91.*tokens/)).toBeVisible({
      timeout: 20_000,
    });
    await expect
      .poll(() => term.getByText(/◯ issue #91 .*tokens/).cells.length > 0, {
        timeout: 5000,
      })
      .toBe(true);
    expect(term.getByText('tf-worker').cells).toEqual([]);
  }, 90_000);
});

/** What the pane says when a hook refuses the agent the a key starts (#1285). */
describe('agent-lifecycle/tf-mod-agent-spawn-denied', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * Claude Code refused the agent on #1272 and the pane said only "denied". A PreToolUse hook that denies the Agent tool
   * refuses the mod's spawn, and the pane names that kind of refusal with a fixed label, not the hook's text (#1285,
   * #835).
   */
  test('a refused by a hook says a hook refused it', async ({ terminal }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    mkdirSync(path.join(cwd, '.claude'));
    const deny = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'no agents here',
      },
    };
    const hooks = {
      PreToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            { type: 'command', command: `echo '${JSON.stringify(deny)}'` },
          ],
        },
      ],
    };
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({
        permissions: {
          defaultMode: 'default',
          allow: ['Agent', 'Bash(node:*)'],
        },
        hooks,
      }),
    );
    const env = {
      ...wiremockEnv('tf-mod/issue-agent-done', log, 'gho_mod'),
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
      term.getByText(
        'tf: no agent on #91: a hook or permission rule refused it',
      ),
    ).toBeVisible();
    await expectTerminal(term.getByText('no agents here')).notToBeVisible();
  }, 60_000);
});

/** A new agent resets a state file an earlier agent left complete (#1169). */
describe('agent-lifecycle/tf-mod-agent-stale-state', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * An earlier agent on #91 ended with no commits and left its state file complete. A new agent started there must mark
   * it working, or tf takes the new agent's first commit for a finished delivery (#1169).
   */
  test('Starting an agent where an earlier one ended complete marks the state file working', async ({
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
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'complete', tries: 1, pid: 1 }),
    );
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
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
      state: 'working',
    });
  }, 60_000);
});

/** Repeated start requests for one issue start only one subagent (#1854). */
describe('agent-lifecycle/tf-mod-agent-start-once', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const TICKS = 3;
  const TICK_MS = 1000;

  /**
   * While GitHub is slow, the loop's wait for the state file to say working runs out, and each next tick asks for the
   * issue's agent again. The fixture's GitHub answers the first task read with a secondary rate limit, so the first
   * start takes over 3s, and the later asks must not start a second agent (#1854).
   */
  test('Several ticks asking for an issue agent that is starting or working start only one subagent', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-shown-at-once', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      TF_REFRESH_MS: String(TICK_MS),
    });
    mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({
      timeout: 20_000,
    });
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const request = `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`;
    // The mod's own clock ticks once a TICK_MS, so the asks come a tick apart, as the loop's do.
    const clock = (count: number) => modTicks(loopUnit(repo), count);
    const ticks = async () => {
      for (let tick = 0; tick < TICKS; tick += 1) {
        await journal.write(request);
        await clock(1);
      }
    };
    const agents = () =>
      requestLog(log).filter(
        ({ url, body }) =>
          url.includes('/v1/messages') && body.includes('Work on issue #91'),
      );

    await ticks();
    await vi.waitFor(
      () =>
        expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 20_000 },
    );
    await ticks();
    await vi.waitFor(() => expect(agents().length).toBeGreaterThan(0), {
      timeout: 20_000,
    });
    // Each subagent's first turn holds its task, and the fixture never answers it, so it stays busy (#2046). A second
    // start would have sent its turn within a few ticks.
    await clock(TICKS + 1);
    expect(agents()).toHaveLength(1);
  }, 90_000);
});

/**
 * The mod follows the loop's journal from the repository it already knows, so a `tf state` that never answers (#1209)
 * does not block agent starts (#1218).
 */
describe('agent-lifecycle/tf-mod-agent-start-state-hangs', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const realCli = path.join(root, 'packages/twilight-factory/dist/cli.js');

  // tf's mod beside a cli whose `tf pane` never answers; every other command is tf's own.
  const modWithHangingState = () => {
    const pkg = mkdtempSync(path.join(tmpdir(), 'tf-hanging-state-'));
    cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
    mkdirSync(path.join(pkg, 'dist'));
    writeFileSync(
      path.join(pkg, 'dist/cli.js'),
      `if (process.argv[2] === 'pane') { setTimeout(() => undefined, 600_000); } else { import(${JSON.stringify(realCli)}); }\n`,
    );
    // Older than the stand-in loop unit, so the mod takes that loop for current and doesn't stop it.
    utimesSync(path.join(pkg, 'dist/cli.js'), 0, 0);
    return path.join(pkg, 'mod');
  };

  /**
   * With `tf state` hung, the mod still reads the journal and runs the agent to complete, so one stuck command cannot
   * stall every agent (#1218).
   */
  test("A start request in the loop's journal runs its agent while tf state never answers", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({
        permissions: { defaultMode: 'default', allow: ['Bash(node:*)'] },
      }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-request', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    startClaude(terminal, cwd, modWithHangingState(), env, { cols: 160 });
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile, seen: '2026-12-01T00:00:00Z' })}`,
    );
    await vi.waitFor(
      () =>
        expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
          state: 'complete',
        }),
      { timeout: 30_000 },
    );
  }, 60_000);
});

/**
 * The mod stops a tf-worker subagent that has made no model request for TF_HUNG_MS (20 minutes unless set), so a hung
 * agent does not hold its issue forever (#609).
 */
describe('agent-lifecycle/tf-mod-idle-agent', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  /**
   * The state file is left working with no live agent, so the agent machine starts it again rather than taking the issue
   * for done (#609).
   */
  test('It stops a tf-worker subagent idle for longer than TF_HUNG_MS, leaving the state working with no live agent', async ({
    terminal,
  }) => {
    const { log, next } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const journal = loopJournal(repo);
    // The fixture's model has the agent list files once, then never answers, so its transcript goes quiet. A shell command would need a permission check that can ask under load (#2046).
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-request-stop', log, 'gho_mod', repo),
      TF_HUNG_MS: '3000',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    startClaude(terminal, cwd, mod, env, { cols: 160 });
    const request = { kind: 'issue', number: 91, dir, stateFile };
    await journal.write(`agent: start ${JSON.stringify(request)}`);
    const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
    await next(
      ({ url, body }) =>
        url.includes('/v1/messages') && body.includes('Work on issue #91'),
    );
    await vi.waitFor(
      () =>
        expect(readState()).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 20_000 },
    );
    await vi.waitFor(
      () => {
        const state = readState();
        expect(state).toMatchObject({ state: 'working', tries: 1 });
        expect(state.pid).toBeUndefined();
      },
      { timeout: 20_000 },
    );
  }, 60_000);
});

/**
 * A tf-worker subagent whose transcript goes quiet is asked whether it is still working before it is stopped (#1060).
 * With no answer by TF_HUNG_MS, the mod stops it and its state file is left working with no pid.
 */
describe('agent-lifecycle/tf-mod-quiet-agent', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  /**
   * The fixture's model has the agent list files once, then never answers, and TF_HUNG_MS is 8 seconds. The ping shows in the chat first, then the stop clears the pid and leaves tries at 1.
   */
  test('It asks a tf-worker subagent whose transcript went quiet whether it is still working, then stops it when no answer comes', async ({
    terminal,
  }) => {
    const { log, next } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const journal = loopJournal(repo);
    // The fixture's model has the agent list files once, then never answers, so the agent's transcript stays quiet. A shell command would need a permission check that can ask under load (#2046).
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-request-stop', log, 'gho_mod', repo),
      TF_HUNG_MS: '8000',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`,
    );
    const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
    await next(
      ({ url, body }) =>
        url.includes('/v1/messages') && body.includes('Work on issue #91'),
    );
    await vi.waitFor(
      () =>
        expect(readState()).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 20_000 },
    );
    await expectTerminal(
      term.getByText('tf: pinged the agent on issue #91'),
    ).toBeVisible({ timeout: 20_000 });
    expect(readState().pid).toEqual(expect.any(Number));
    await vi.waitFor(
      () => {
        const state = readState();
        expect(state).toMatchObject({ state: 'working', tries: 1 });
        expect(state.pid).toBeUndefined();
      },
      { timeout: 20_000 },
    );
  }, 60_000);
});

/**
 * The mod registers the tf-worker agent type itself, so issue agents start in a repository with no .claude/agents
 * (#1485).
 */
describe('agent-lifecycle/tf-mod-worker-registered', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const startOn91 = async (
    terminal: Parameters<typeof startClaude>[0],
    modDir: string,
  ) => {
    const { log, next } = await wiremockRequests();
    const env = {
      ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    return {
      term: startClaude(terminal, await gitRepo(), modDir, env, { cols: 160 }),
      next,
    };
  };

  /**
   * The mod's worker.ts spelled $.plugin in a way Claude Code refuses, so the mod didn't load, and no agent started once the
   * repository's own .claude/agents/tf-worker.md was gone (#1485).
   */
  test("a starts an issue agent of the mod's registered type in a repository with no .claude/agents", async ({
    terminal,
  }) => {
    const { term, next } = await startOn91(terminal, mod);
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('x close')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expectTerminal(
      term.getByText(/tf: (?:no )?agent on #91/),
    ).toBeVisible({ timeout: 15_000 });
    expect(
      term.getByText('tf: no agent on #91').cells.length,
      'the pane says no agent started',
    ).toBe(0);
    const request = await next(
      ({ url, body }) =>
        url.includes('/v1/messages') && body.includes('Work on issue #91'),
    );
    expect(request.body).toContain(
      "You are one of twilight factory's (tf's) agents.",
    );
  }, 60_000);

  // The mod's copy has no brief to register, and the loop's CLI is the real one beside it.
  const modWithoutBrief = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-mod-no-brief-'));
    cpSync(mod, path.join(dir, 'mod'), { recursive: true });
    rmSync(path.join(dir, 'mod/worker/tf-worker.md'));
    symlinkSync(path.join(mod, '../dist'), path.join(dir, 'dist'));
    return path.join(dir, 'mod');
  };

  /**
   * With the brief removed from the mod's copy, registration fails. The pane must say so with a fixed reason, not fail
   * silently.
   */
  test('a failed registration of the tf-worker type shows in the pane', async ({
    terminal,
  }) => {
    const { term } = await startOn91(terminal, modWithoutBrief());
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('x close')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expectTerminal(
      term.getByText("tf: no agent on #91: couldn't register tf-worker"),
    ).toBeVisible({ timeout: 15_000 });
  }, 60_000);
});

/**
 * START_AGENT and STOP_AGENT are requests that tf's loop writes to its journal for the Claude Code mod to carry out (#805).
 * A start request names only its target and worktree, because journald splits long lines, so the mod fetches the prompt
 * itself (#817). These specs read the requests from `tf run`'s output (#2370).
 */
describe('agent-lifecycle/implementors/agent-requests', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const run = async (fixture: string, cwd: string) => {
    const { log } = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture, log, 'gho_agent_requests'),

      TF_REFRESH_MS: '200',
      TF_WATCH_MS: '200',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return () => output;
  };

  /**
   * The request is one journal line of JSON with the target, worktree, state file and the time of the target's last change.
   * The prompt stays out so the line stays short (#817). The last change is the latest comment that isn't tf's own, so a
   * tf comment doesn't count as new work.
   */
  test('START_AGENT asks the mod for a subagent for the target, with its worktree and seen, and no prompt', async () => {
    const cwd = realpathSync(await gitRepo());
    const output = await run('agent-requests/start', cwd);
    await expect
      .poll(output, { timeout: 20_000, interval: 200 })
      .toMatch(/^agent: start /m);
    const line = output().match(/^agent: start .*\n/m)?.[0] ?? '';
    const dir = path.join(cwd, '.worktrees', 'issue-12');
    expect(JSON.parse(line.slice('agent: start '.length))).toEqual({
      kind: 'issue',
      number: 12,
      dir,
      stateFile: path.join(dir, '.state', 'agent', 'agent.json'),
      seen: '2026-12-01T00:00:00Z',
    });
    expect(line.endsWith('\n')).toBe(true);
  }, 40_000);
});

/** How fast an issue row shows that its agent started or stopped (#1334). */
describe('oversight/tf-mod-agent-shown-at-once', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const BOUND_MS = 1500;
  const AT_WORK = /🤖 +[◐◓◑◒] #91 Open and in review/;

  /**
   * Whether an agent works is known the moment tf asks for it, so the row follows the request, however long the task
   * takes to fetch. The fixture's GitHub answers the task's issue read with a secondary rate limit, so the task takes
   * over 3s (#1334).
   */
  test('An issue row shows its agent within a second of the start request and drops it within a second of the stop', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = await gitRepo(repo);
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv('tf-mod/agent-shown-at-once', log, 'gho_mod', repo),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }),
    );
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({
      timeout: 20_000,
    });
    // As tf's CREATE_WORKTREE leaves it, once the loop's one tick has read the list.
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const shown = () => term.getByText(AT_WORK).cells.length > 0;
    expect(shown()).toBe(false);

    const asked = Date.now();
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`,
    );
    await expect.poll(shown, { timeout: 20_000, interval: 50 }).toBe(true);
    expect(Date.now() - asked).toBeLessThan(BOUND_MS);
    // The state file notes the ask under the session's pid, so the browser's pane shows the agent as soon (#2283).
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
      state: 'not-started',
      starting: expect.any(Number),
    });

    await vi.waitFor(
      () =>
        expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 20_000 },
    );
    const stopped = Date.now();
    await journal.write(`agent: stop ${JSON.stringify({ name: 'issue #91' })}`);
    await expect.poll(shown, { timeout: 20_000, interval: 50 }).toBe(false);
    expect(Date.now() - stopped).toBeLessThan(BOUND_MS);
  }, 90_000);
});

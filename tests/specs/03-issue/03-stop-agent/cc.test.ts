/** 03-issue/03-stop-agent, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import { execFileSync } from 'node:child_process';
import { cpSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { vi } from 'vitest';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { loopJournal } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { specRepo } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runTf } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { afterEach } from 'vitest';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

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

  /** A stopped agent drops its pid but keeps the working state, so tf sees no live agent and can start one again. */
  test('A stop request stops the subagent, which leaves the state working with no live agent', async ({
    terminal,
  }) => {
    const { next, journal, readState } = await start(
      terminal,
      'tf-mod/agent-request-stop',
    );
    await next(isAgent);
    await vi.waitFor(
      () =>
        expect(readState()).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 20_000 },
    );
    await journal.write(`agent: stop ${JSON.stringify({ name: 'issue #91' })}`);
    await vi.waitFor(
      () => {
        const state = readState();
        expect(state).toMatchObject({ state: 'working', tries: 1 });
        expect(state.pid).toBeUndefined();
      },
      { timeout: 20_000 },
    );
  }, 60_000);

  /**
   * A subagent stopped while its first model request is still out drops its pid the same way, so tf doesn't keep
   * seeing a stopped agent as running (#2068).
   */
  test('A stop request before the subagent hears back from the model still drops its pid', async ({
    terminal,
  }) => {
    const { journal, readState } = await start(
      terminal,
      'tf-mod/agent-request-stop-unanswered',
    );
    // No `next(isAgent)`: the proxy's `next` resolves only once a request is answered, and this one never is.
    await vi.waitFor(
      () =>
        expect(readState()).toMatchObject({
          state: 'working',
          pid: expect.any(Number),
        }),
      { timeout: 20_000 },
    );
    await journal.write(`agent: stop ${JSON.stringify({ name: 'issue #91' })}`);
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
 * Closing an issue stops the agent working on it, so no agent keeps spending turns on work nobody wants any more (#2377).
 * The spec reads from `tf run`'s output which agents tf asks its mod to start and stop.
 */
describe('agent-lifecycle/agent-starts/issue-closed', () => {
  const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

  /**
   * #91 is open and labeled claim, so tf starts its agent with a task that names the issue. Then GitHub reports #91 closed,
   * and tf stops that agent.
   */
  test.skip('Closing an issue stops the agent working on it', async () => {
    const { log } = await wiremockRequests();
    const { requests, tf } = await runTf({
      fixture: 'agent-starts/claimed-issue',
      log,
      env: { ...EVERY, GH_TOKEN: 'gho_issue_closed' },
    });
    const started = () => [
      ...new Set(
        requests().flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])),
      ),
    ];
    await vi.waitFor(() => expect(started()).toEqual(['issue #91']), {
      timeout: 20_000,
      interval: 200,
    });
    expect(tf('prompt', 'issue', '91')).toContain(
      'https://github.com/thekevinscott/twilightfactory/issues/91',
    );
    wiremockEnv('agent-starts/closed-issue', log);
    await vi.waitFor(
      () =>
        expect(requests()).toContainEqual({ kind: 'stop', name: 'issue #91' }),
      { timeout: 20_000, interval: 200 },
    );
    const own = requests().filter(({ name }) => name === 'issue #91');
    expect(own.at(-1)?.kind).toBe('stop');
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

  /** Subagents are named `issue #N` or `pr #N`, so the stop request names the one to end. An iceboxed issue's working agent gets one. */
  test('STOP_AGENT asks the mod to stop the subagent by name', async () => {
    const cwd = realpathSync(await gitRepo());
    const dir = path.join(cwd, '.worktrees', 'issue-12');
    execFileSync('git', ['worktree', 'add', '-q', dir, '-b', 'issue-12'], {
      cwd,
    });
    const stateFile = path.join(dir, '.state', 'agent', 'agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'working', tries: 1, pid: process.pid }),
    );
    const output = await run('agent-requests/stop', cwd);
    await expect
      .poll(output, { timeout: 20_000, interval: 200 })
      .toMatch(/^agent: stop /m);
    expect(output().match(/^agent: stop .*\n/m)?.[0]).toBe(
      'agent: stop {"name":"issue #12"}\n',
    );
    await expect
      .poll(() => JSON.parse(readFileSync(stateFile, 'utf8')).state, {
        timeout: 10_000,
        interval: 200,
      })
      .toBe('stopped');
  }, 40_000);
});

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

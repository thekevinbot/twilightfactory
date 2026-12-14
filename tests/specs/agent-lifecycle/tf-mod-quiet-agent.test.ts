/**
 * A tf-worker subagent whose transcript goes quiet is asked whether it is still working before it is stopped (#1060).
 * With no answer by TF_HUNG_MS, the mod stops it and its state file is left working with no pid.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect, vi } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopJournal, specRepo } from '../../utils/systemd.ts';
import { startLoop } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * The fixture's model has the agent list files once, then never answers, and TF_HUNG_MS is 8 seconds. The ping shows in the chat first, then the stop clears the pid and leaves tries at 1.
 */
test('It asks a tf-worker subagent whose transcript went quiet whether it is still working, then stops it when no answer comes', async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const repo = specRepo();
  const cwd = await gitRepo(repo);
  cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), { recursive: true });
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }));
  const dir = path.join(cwd, '.worktrees/issue-91');
  execFileSync('git', ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'], { cwd });
  const stateFile = path.join(dir, '.state/agent/agent.json');
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ state: 'not-started', tries: 1 }));
  const journal = loopJournal(repo);
  // The fixture's model has the agent list files once, then never answers, so the agent's transcript stays quiet. A shell command would need a permission check that can ask under load (#2046).
  const env = startLoop(cwd, {
    ...wiremockEnv('tf-mod/agent-request-stop', log, 'gho_mod', repo),
    TF_HUNG_MS: '8000',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  });
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await journal.write(`agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`);
  const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
  await next(({ url, body }) => url.includes('/v1/messages') && body.includes('Work on issue #91'));
  await vi.waitFor(() => expect(readState()).toMatchObject({ state: 'working', pid: expect.any(Number) }), { timeout: 20_000 });
  await expectTerminal(term.getByText('tf: pinged the agent on issue #91')).toBeVisible({ timeout: 20_000 });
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

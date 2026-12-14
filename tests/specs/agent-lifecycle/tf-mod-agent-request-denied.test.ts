/** A start request from tf's loop that Claude Code refuses shows a fixed label on the pane (#1294). */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopJournal, specRepo } from '../../utils/systemd.ts';
import { startLoop } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * A start the loop asks for that Claude Code refuses shows the same fixed label as the a key's (#1285), never the
 * hook's own text (#835, #1294).
 */
test('A refused start request shows why on the pane', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  const cwd = await gitRepo(repo);
  mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  const deny = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no agents here' } };
  const hooks = { PreToolUse: [{ matcher: 'Agent', hooks: [{ type: 'command', command: `echo '${JSON.stringify(deny)}'` }] }] };
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: ['Agent', 'Bash(node:*)'] }, hooks }));
  const dir = path.join(cwd, '.worktrees/issue-91');
  execFileSync('git', ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'], { cwd });
  const stateFile = path.join(dir, '.state/agent/agent.json');
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ state: 'not-started', tries: 1 }));
  const journal = loopJournal(repo);
  const env = startLoop(cwd, { ...wiremockEnv('tf-mod/agent-request', log, 'gho_mod', repo), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await journal.write(`agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`);
  await expectTerminal(term.getByText('tf: no agent on #91: a hook or permission rule refused it')).toBeVisible({ timeout: 20_000 });
  await expectTerminal(term.getByText('no agents here')).notToBeVisible();
}, 60_000);

/** What the pane says when a hook refuses the agent the a key starts (#1285). */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { opens } from '../../utils/pane.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * Claude Code refused the agent on #1272 and the pane said only "denied". A PreToolUse hook that denies the Agent tool
 * refuses the mod's spawn, and the pane names that kind of refusal with a fixed label, not the hook's text (#1285,
 * #835).
 */
test('a refused by a hook says a hook refused it', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  mkdirSync(path.join(cwd, '.claude'));
  const deny = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no agents here' } };
  const hooks = { PreToolUse: [{ matcher: 'Agent', hooks: [{ type: 'command', command: `echo '${JSON.stringify(deny)}'` }] }] };
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: ['Agent', 'Bash(node:*)'] }, hooks }));
  const env = { ...wiremockEnv('tf-mod/issue-agent-done', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('start agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(/tf: (?:no )?agent on #91/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tf: no agent on #91: a hook or permission rule refused it')).toBeVisible();
  await expectTerminal(term.getByText('no agents here')).notToBeVisible();
}, 60_000);

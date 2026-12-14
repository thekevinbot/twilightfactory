/**
 * The a key treats a finished agent named for an issue as no agent on it (#1276).
 */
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
 * A finished agent named for the issue is no agent on it, for the a key as for the pane. The fake model starts
 * an agent described as `issue #91`, and every later request ends its turn, so that agent finishes (#1276).
 */
test('a on an issue whose only agent has finished starts a new one', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  mkdirSync(path.join(cwd, '.claude'));
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: ['Agent', 'Bash(node:*)'] } }));
  const env = { ...wiremockEnv('tf-mod/issue-agent-done', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.submit('start an agent on 91');
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('agent · completed')).toBeVisible({ timeout: 20_000 });
  await expectTerminal(term.getByText('start agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(/tf: (?:no )?agent (?:already )?on #91/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tf: agent on #91')).toBeVisible();
}, 60_000);

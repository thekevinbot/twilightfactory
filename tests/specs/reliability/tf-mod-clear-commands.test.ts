/** The mod's slash commands still work after /clear (#929). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// /clear starts a new session and fires no session.start, so the mod's commands must come back another way (#929).
const cleared = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  term.submit('/clear');
  return term;
};

/** /clear starts a new session and fires no session.start, so the mod's commands must come back another way (#929). */
test('It still opens the pane from /twilightfactory after /clear', async ({ terminal }) => {
  const term = await cleared(terminal);
  term.submit('/twilightfactory');
  await expectTerminal(term.getByText('tf pane opened')).toBeVisible({ timeout: 15_000 });
});

/** Escape in the pane's issue view (#593). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { claudeVersion, startClaude } from '../../utils/claude-code.ts';
import { opens } from '../../utils/pane.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/** Escape goes back to the list as it does in tf's own screen, so the keys mean the same in both (#593). */
test('Escape leaves the issue view for the list, as in tf', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, { mod, env: { ...proxyEnv('claude-code/issue-view', log), GH_TOKEN: 'gho_mod' }, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  term.write('\x1b');
  await expectTerminal(term.getByText('Last line of the body')).notToBeVisible();
  await expectTerminal(term.getByText(/#90 Open since last week/)).toBeVisible();
});

/**
 * Up from an empty prompt moves the keys into the pane, and Escape gives them back (#573).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { claudeVersion, startClaude } from '../../utils/claude-code.ts';
import { backToList, opens } from '../../utils/pane.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * Enter after Up opens #91, the newest open issue, so Up put the keys on that row. After Escape, typed text lands in the
 * prompt again, so the pane never traps the keyboard.
 */
test('Up from an empty prompt gives the pane the keys on the newest open issue, and Escape hands them back', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, { mod, env: { ...proxyEnv('pr-pane/recent', log), GH_TOKEN: 'gho_mod' }, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#90 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await backToList(term);
  term.write('g');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('\x1b');
  term.write('hello');
  await expectTerminal(term.getByText(/❯\shello/)).toBeVisible();
});

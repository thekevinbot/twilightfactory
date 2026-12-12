/** An expanded epic hides its closed sub-issues behind a toggle row (#1834). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect } from 'vitest';
import { claudeVersion, startClaude } from '../../utils/claude-code.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The pr-pane/epics fixture has epic #120 with open #121 and #122 and closed #123, then plain issue #90. Under an
 * expanded epic, the first row shows or hides its closed sub-issues; collapsing the epic forgets the choice (#1834).
 * The command bar offers e only on an epic's row, and only #120 is one, so it shows where the ring is before e and Enter.
 */
test("An epic's first row toggles its closed sub-issues, and collapsing the epic hides them again", async ({ terminal }) => {
  const { log } = await proxyRequests();
  const env = { ...proxyEnv('pr-pane/epics', log), GH_TOKEN: 'gho_epics' };
  const term = startClaude(terminal, { mod, env, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/▸ .*#120 Nest the pane \(1\/3\)/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('e expand')).toBeVisible({ timeout: 15_000 });
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  await expectTerminal(term.getByText('show 1 closed')).toBeVisible();
  await expectTerminal(term.getByText('#123')).notToBeVisible();
  const [epic] = term.getByText('#120').cells;
  const [toggle] = term.getByText('show 1 closed').cells;
  const [child] = term.getByText('#121').cells;
  expect(toggle?.row).toBe((epic?.row ?? -2) + 1);
  expect(child?.row).toBe((epic?.row ?? -3) + 2);

  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  term.write('\x1b[B');
  // The toggle row is no issue row, so the bar goes; Enter there toggles, where on #121 it would open the issue.
  await expectTerminal(term.getByText('e collapse')).notToBeVisible();
  term.write('\r');
  await expectTerminal(term.getByText(/#123 Finished child task/)).toBeVisible();
  await expectTerminal(term.getByText('hide 1 closed')).toBeVisible();

  term.write('\x1b[A');
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).notToBeVisible();
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  await expectTerminal(term.getByText('show 1 closed')).toBeVisible();
  await expectTerminal(term.getByText('#123')).notToBeVisible();
}, 60_000);

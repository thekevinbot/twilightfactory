/**
 * The pane takes vim's motion keys as well as the arrows (#709).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// The pr-pane/epics fixture: epic #120 with sub-issues #121, #122 and #123, then plain issue #90.
// ctrl+x tab gives the pane the keys on the epic; e expands it (#1030).
const expanded = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/epics', log, 'gho_epics') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/▸ .*#120 Nest the pane \(1\/3\)/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('#120 Nest the pane')).toHaveStyle({ reverse: true });
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  return term;
};

/**
 * Uses the pr-pane/epics fixture with epic #120 expanded. The row that toggles closed sub-issues sits first under the epic
 * (#1834), so j stops there before #121.
 */
test('j and k move the ring down and up the pane, as the arrows do', async ({ terminal }) => {
  const term = await expanded(terminal);
  // The row that toggles closed sub-issues sits first under the epic (#1834).
  term.write('j');
  await expectTerminal(term.getByText('show 1 closed')).toHaveStyle({ reverse: true });
  term.write('j');
  await expectTerminal(term.getByText('#121 First child task')).toHaveStyle({ reverse: true });
  term.write('j');
  await expectTerminal(term.getByText('#122 Second child task')).toHaveStyle({ reverse: true });
  term.write('k');
  await expectTerminal(term.getByText('#121 First child task')).toHaveStyle({ reverse: true });
});

/** G lands on plain issue #90, the last row, and g returns to epic #120 at the top. */
test('G jumps the ring to the last row of the pane and g back to the first', async ({ terminal }) => {
  const term = await expanded(terminal);
  term.write('G');
  await expectTerminal(term.getByText('#90 A plain issue')).toHaveStyle({ reverse: true });
  term.write('g');
  await expectTerminal(term.getByText('#120 Nest the pane')).toHaveStyle({ reverse: true });
});

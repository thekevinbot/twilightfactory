/**
 * Left then right on a plain issue row leaves the pane and its focus where they were (#928).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The pr-pane/epics fixture: epic #120, then plain issue #90. A plain row has nothing to fold, so the two keys do nothing,
 * and k still moves from #90 to #120. The command bar offers e only on an epic's row, and e there opens #120.
 */
test.skip('Left then right on a plain issue row keeps the pane open with the ring on it', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/epics', log, 'gho_epics') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/▸ .*#120 Nest the pane/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('e expand')).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[B');
  await expectTerminal(term.getByText('e expand')).notToBeVisible();
  term.write('\x1b[D');
  term.write('\x1b[C');
  // k reaches the epic only from #90 on the open pane, so it shows the two keys left both where they were. Up would not:
  // from an empty prompt it takes the pane on the newest issue, #120.
  term.write('k');
  await expectTerminal(term.getByText('e expand')).toBeVisible();
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  await expectTerminal(term.getByText('#90 A plain issue')).toBeVisible();
}, 60_000);

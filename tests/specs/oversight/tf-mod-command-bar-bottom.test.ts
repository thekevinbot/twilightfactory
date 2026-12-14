/** Where the command bar sits when the pane is taller than its list (#1013). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const BAR = 'a start an agent';

/**
 * In fullscreen the pane docks beside the transcript and runs down to the rule over the prompt, far taller than a two-
 * issue list. The bar sits at the bottom, not under the last row (#1013).
 */
test('It draws the command bar on the pane last row when the list is shorter than the pane', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'), CLAUDE_CODE_NO_FLICKER: '1' };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText(BAR)).toBeVisible();
  const [rule] = term.getByText(/^─{100,}/).cells;
  // The dock keeps its last row, beside the transcript's footer, for itself: the body ends on the row above it.
  await expect.poll(() => term.getByText(BAR).cells[0]?.row).toBe(rule.row - 2);
}, 60_000);

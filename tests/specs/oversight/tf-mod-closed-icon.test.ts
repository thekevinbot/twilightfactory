/** The icon a closed issue fades out with tells a fix from a close without one (#914). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/** #41 closes as completed and #40 as not planned, both at once, so each row must take its own reason (#914). */
test('An issue closed without a fix fades with 🚫, a fixed one with ✅', async ({ terminal }) => {
  const env = { TF_FADE_HOLD_MS: '8000', TF_FADE_MS: '1000' };
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/fading', log, 'gho_mod'), ...env }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#40 Merges first/)).toBeVisible({ timeout: 15_000 });
  wiremockEnv('pr-pane/fading-closed', log);
  await expectTerminal(term.getByText(/✅ +● #41 Merges second/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/🚫 +● #40 Merges first/)).toBeVisible();
}, 40_000);

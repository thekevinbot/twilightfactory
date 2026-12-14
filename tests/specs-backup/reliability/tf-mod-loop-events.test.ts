/**
 * The pane refreshes on the loop's journal, not on a timer, so it shows changes as tf sees them (#670).
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The refresh clock is set to ten minutes, so only the loop's journal line can make the pane show #41 merged. The loop
 * runs under the test's own systemd, sees the fixture change on its watch and says so in its journal.
 */
test("The pane refreshes when tf's loop says GitHub changed, not on its clock", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/fading', log, 'gho_mod'), TF_REFRESH_MS: '600000' };
  const cwd = await gitRepo();
  // The loop says GitHub changed once per burst and again a dozen watches later, so the watch runs fast here (#1139).
  writeFileSync(path.join(cwd, '.twilightfactory.local.toml'), 'watch_ms = 200\n');
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#41 Merges second/)).toBeVisible({ timeout: 15_000 });
  wiremockEnv('pr-pane/fading-merged', log);
  await expectTerminal(term.getByText(/✅ +● #41 Merges second/)).toBeVisible({ timeout: 10_000 });
}, 40_000);

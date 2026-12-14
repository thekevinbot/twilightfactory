/**
 * tf's state shows only in the pane, never in Claude Code's footer (#743).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { screenText } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const RUNS = 'api.github.com/repos/thekevinscott/twilightfactory/actions/workflows/tests.yml/runs';

/**
 * tf's state lives in the pane's top row; Claude Code's footer shows nothing from tf (#743, #133). After two refreshes the
 * status text appears once, with no `tf: tf` footer line. The second refresh reads the same issues with a measured run, and the spec checks
 * the screen only once it shows that run: a read counted on the loop is not yet drawn, and a read caught while the spec
 * restarts its loop draws "did not answer" until the next one (#2410).
 */
test.skip("It keeps tf's state out of Claude Code's footer across a refresh", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = wiremockEnv('pr-pane/recent', log, 'gho_mod');
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  // The mod reads GitHub when tf's loop says in its journal that it changed (#749).
  const runReads = () => requestLog(log).filter(({ url }) => url.includes(RUNS)).length;
  const seen = runReads();
  await expect.poll(runReads, { timeout: 15_000 }).toBeGreaterThan(seen);
  wiremockEnv('pr-pane/recent-measured', log);
  await expectTerminal(term.getByText('tests running (measured)')).toBeVisible({ timeout: 15_000 });
  const text = screenText(term);
  expect(text.match(/tests running \(/g), `tests running on the screen:\n${text}\n`).toHaveLength(1);
  expect(text).not.toMatch(/tf: tf/);
});

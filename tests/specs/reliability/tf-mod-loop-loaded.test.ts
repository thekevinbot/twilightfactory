/**
 * The mod starts tf's loop again when its unit exited but systemd still holds it loaded (#698).
 */
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, loadedLoop, loopUnit, specRepo, unitShow } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * `tf run` exits when its code changes (#597). A session's unit still wants the loop's unit, so systemd keeps it loaded
 * and systemd-run refuses the name (#698); `systemctl start` is the way back.
 */
test("It starts tf's loop again when its unit exited but stays loaded", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  loadedLoop(repo);
  startClaude(terminal, gitRepo(repo), mod, wiremockEnv('pr-pane/recent', log, 'gho_mod'), { cols: 160 });
  await expect.poll(() => unitShow(loopUnit(repo), 'ActiveState').ActiveState, { timeout: 15_000 }).toBe('active');
});

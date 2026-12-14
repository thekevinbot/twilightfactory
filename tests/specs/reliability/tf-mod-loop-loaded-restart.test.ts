/**
 * A loop unit that stays loaded still gets the restart settings a newer mod asks for (#1313).
 */
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, dropIn, loadedLoop, loopUnit, specRepo, unitShow } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * A session's unit keeps the loop's unit loaded, so systemd-run refuses the name and the loop would start as its unit was
 * first made (#1313). The mod writes the settings as a drop-in and reloads systemd before the start.
 */
test('It gives a loaded loop unit the restart settings before starting it', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  loadedLoop(repo);
  startClaude(terminal, gitRepo(repo), mod, wiremockEnv('pr-pane/recent', log, 'gho_mod'), { cols: 160 });
  const loop = loopUnit(repo);
  // The session's unit wants the loop, so the loaded unit is active before the mod writes its drop-ins.
  await expect.poll(() => dropIn(loop, 'restart.conf') ?? '', { timeout: 15_000 }).toMatch(/^\[Service\]\nRestart=on-success\nRestartSec=1\n/);
  await expect.poll(() => unitShow(loop, 'ActiveState').ActiveState, { timeout: 15_000 }).toBe('active');
  await expect
    .poll(() => unitShow(loop, 'Restart', 'RestartUSec', 'NeedDaemonReload'), { timeout: 15_000 })
    .toEqual({ Restart: 'on-success', RestartUSec: '1s', NeedDaemonReload: 'no' });
});

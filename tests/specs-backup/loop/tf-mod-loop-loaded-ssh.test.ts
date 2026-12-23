/**
 * A loop unit that stays loaded keeps the session's SSH command across systemd's restarts (#1404).
 */
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, dropIn, loadedLoop, loopUnit, specRepo, unitEnvironment, unitShow } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * A loaded unit made without the key starts with the user manager's copy, which the mod unsets after, so systemd's restart
 * on new code ran the loop with no key (#1404). A drop-in on the unit keeps the key.
 */
test("It gives a loaded loop unit the session's SSH command, so systemd's restart on new code keeps it", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  loadedLoop(repo);
  startClaude(terminal, gitRepo(repo), mod, { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), GIT_SSH_COMMAND: 'ssh -i /robot' }, { cols: 160 });
  const loop = loopUnit(repo);
  // The session's unit wants the loop, so the loaded unit is active before the mod writes its drop-ins.
  await expect.poll(() => dropIn(loop, 'ssh.conf'), { timeout: 15_000 }).toBe(['[Service]', 'Environment="GIT_SSH_COMMAND=ssh -i /robot"', ''].join('\n'));
  await expect.poll(() => unitShow(loop, 'ActiveState').ActiveState, { timeout: 15_000 }).toBe('active');
  await expect.poll(() => unitEnvironment(loop), { timeout: 15_000 }).toContain('GIT_SSH_COMMAND=ssh -i /robot');
  expect(unitShow(loop, 'NeedDaemonReload').NeedDaemonReload).toBe('no');
});

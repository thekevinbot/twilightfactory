/**
 * The mod hands the session's GIT_SSH_COMMAND to tf's loop, which pulls main over the remote's SSH URL (#689).
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, loadedLoop, loopUnit, specRepo, unitEnvironment, unitShow } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { systemdEnv } from '../../utils/user-manager.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// The loop pulls main over the remote's SSH URL, so it needs the session's SSH command (#689). A unit that stays
// loaded keeps the environment it was made with (#698), so the command goes through the user manager for the start.
const startWithSsh = async (terminal: Parameters<typeof startClaude>[0], loaded: boolean) => {
  const repo = specRepo();
  cleanUpUnits(repo);
  if (loaded) {
    loadedLoop(repo);
  }
  const { log } = await wiremockRequests();
  startClaude(terminal, gitRepo(repo), mod, { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), GIT_SSH_COMMAND: 'ssh -i /robot' });
  return { loop: loopUnit(repo) };
};

const managerEnvironment = () => execFileSync('systemctl', ['--user', 'show-environment'], { encoding: 'utf8', env: { ...process.env, ...systemdEnv() } });

/** The command goes into the user manager's environment for the start, then out again, so the new unit picks it up. */
test("It gives tf's loop the session's SSH command when it makes the loop's unit, so the loop can pull main", async ({ terminal }) => {
  const { loop } = await startWithSsh(terminal, false);
  await expect.poll(() => unitEnvironment(loop), { timeout: 15_000 }).toContain('GIT_SSH_COMMAND=ssh -i /robot');
  await expect.poll(managerEnvironment).not.toContain('GIT_SSH_COMMAND=ssh -i /robot');
});

/**
 * A unit that stays loaded keeps the environment it was made with (#698), so the mod sets the command before `systemctl
 * start` too.
 */
test("It gives tf's loop the session's SSH command when it starts a loaded unit again, so the loop can pull main", async ({ terminal }) => {
  const { loop } = await startWithSsh(terminal, true);
  await expect.poll(() => unitShow(loop, 'ActiveState').ActiveState, { timeout: 15_000 }).toBe('active');
  await expect.poll(() => unitEnvironment(loop)).toContain('GIT_SSH_COMMAND=ssh -i /robot');
  await expect.poll(managerEnvironment).not.toContain('GIT_SSH_COMMAND=ssh -i /robot');
});

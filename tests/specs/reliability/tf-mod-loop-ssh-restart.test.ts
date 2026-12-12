/**
 * The session's SSH command goes on the loop's unit itself, so it survives systemd's restarts (#1328).
 */
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, loopUnit, specRepo, unitEnvironment } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * systemd starts the loop again on new code after the mod has unset the user manager's copy (#1328). Only a `--setenv` on
 * the unit carries the key through that.
 */
test("It puts the session's SSH command on tf's loop's unit, so the loop keeps it when systemd starts it again on new code", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  const env: Record<string, string> = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), GIT_SSH_COMMAND: 'ssh -i /robot' };
  startClaude(terminal, gitRepo(repo), mod, env);
  const loop = loopUnit(repo);
  await expect.poll(() => unitEnvironment(loop), { timeout: 15_000 }).toContain(`GH_TOKEN=${env.GH_TOKEN}`);
  expect(unitEnvironment(loop)).toContain('GIT_SSH_COMMAND=ssh -i /robot');
});

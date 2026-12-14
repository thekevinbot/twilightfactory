/**
 * The mod passes the bot's git identity and signing config to tf's loop (#1905, #1910).
 */
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, dropIn, loopUnit, specRepo, unitEnvironment } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const identity = {
  GIT_AUTHOR_NAME: 'bot',
  GIT_AUTHOR_EMAIL: 'bot@example.com',
  GIT_COMMITTER_NAME: 'bot',
  GIT_COMMITTER_EMAIL: 'bot@example.com',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'user.signingkey',
  GIT_CONFIG_VALUE_0: '/robot.pub',
  GIT_CONFIG_KEY_1: 'commit.gpgsign',
  GIT_CONFIG_VALUE_1: 'true',
};

/**
 * The loop builds the train's merge commits itself. Without the bot's identity and signing config, git falls back to
 * Kevin's global config, cannot sign, and every build fails (#1905, #1910).
 */
test("It gives tf's loop the session's git identity and signing config, so the loop can sign the train's merge commits", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  startClaude(terminal, gitRepo(repo), mod, { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), GIT_SSH_COMMAND: 'ssh -i /robot', ...identity }, { cols: 160 });
  const loop = loopUnit(repo);
  await expect.poll(() => unitEnvironment(loop), { timeout: 15_000 }).toContain('GIT_SSH_COMMAND=ssh -i /robot');
  for (const [name, value] of Object.entries(identity)) {
    expect(unitEnvironment(loop)).toContain(`${name}=${value}`);
  }
  expect(dropIn(loop, 'git-identity.conf')).toBe(
    ['[Service]', ...Object.entries(identity).map(([name, value]) => `Environment="${name}=${value}"`), ''].join('\n'),
  );
});

/**
 * Each issue row ends with tf's latest comment, so Kevin sees what tf last did without opening the issue (#572).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The note can come from the issue or from the pull request that closes it (#92 here). Comments by others,
 * such as `Any news here?`, never show.
 */
test("It ends each issue's row with tf's latest comment on it or on the pull request that closes it", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('tf-mod/notes', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 Open and in review +#92 tf started the conflict resolver at sha92\./)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#90 Open since last week +tf started a new agent on this issue \(2 of 3\)\./)).toBeVisible();
  expect(term.getByText('Any news here?').cells).toEqual([]);
});

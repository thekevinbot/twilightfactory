/**
 * The mod works in any repository, not only tf's own (#1118).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, unitShow } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * Started in a checkout of thekevinbot/sample-repo, the mod names the loop's unit after that repo, runs it there, and
 * sends no request about thekevinscott/twilightfactory (#1118).
 */
test("It shows the repository's main and issues, and starts the loop in its checkout", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  cleanUpUnits('thekevinbot/sample-repo');
  const cwd = gitRepo('thekevinbot/sample-repo');
  const term = startClaude(terminal, cwd, mod, wiremockEnv('tf-mod/sample-repo', log, 'gho_mod'), { cols: 160 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible();
  await expect
    .poll(() => unitShow('tf-run-thekevinbot-sample-repo.service', 'LoadState', 'WorkingDirectory'), { timeout: 15_000 })
    .toEqual({ LoadState: 'loaded', WorkingDirectory: cwd });
  expect(
    requestLog(log)
      .map(({ url }) => url)
      .filter(url => url.includes('thekevinscott/twilightfactory')),
  ).toEqual([]);
});

/** The mod's refresh clock costs no GitHub reads (#749). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopJournal, loopUnit, modTicks, specRepo } from '../../utils/systemd.ts';
import { loopLog, startLoop } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const githubReads = (log: string) => requestLog(log).filter(({ url }) => url.includes('api.github.com')).length;

/**
 * The clock still restarts tf's loop, but GitHub is read only when the loop's journal says something changed, which
 * keeps the shared rate limit for real work (#749).
 */
test("The mod's clock reads nothing from GitHub; a changed line in the loop's journal refreshes the pane", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  const cwd = gitRepo(repo);
  const journal = loopJournal(repo);
  const env = startLoop(cwd, { ...wiremockEnv('pr-pane/fading', log, 'gho_mod', repo), TF_REFRESH_MS: '300' });
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#41 Merges second/)).toBeVisible({ timeout: 15_000 });
  await modTicks(loopUnit(repo), 2);
  const reads = githubReads(log);
  await modTicks(loopUnit(repo), 4);
  expect(githubReads(log)).toBe(reads);
  // The spec's loop reads GitHub under a log of its own, and starts again on the new fixture.
  wiremockEnv('pr-pane/fading-merged', log);
  wiremockEnv('pr-pane/fading-merged', loopLog(log));
  await journal.write('changed: issues');
  await expectTerminal(term.getByText(/✅ +● #41 Merges second/)).toBeVisible({ timeout: 10_000 });
}, 60_000);

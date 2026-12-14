/** A closed issue's fading row survives a stale read of GitHub (#715). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { loopJournal, loopUnit, modTicks, specRepo } from '../../utils/systemd.ts';
import { loopLog, startLoop } from '../../utils/tf.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * #41 closes, then a lagging read of GitHub lists it open again while its row still fades; the row must not flip back.
 * tf's loop says in its journal that GitHub changed before each read (#715, #749).
 */
test('A completed issue keeps its ✅ while it fades, even when a stale read lists it open again', async ({ terminal }) => {
  const env = { TF_FADE_HOLD_MS: '8000', TF_FADE_MS: '1000', TF_REFRESH_MS: '300' };
  const { log } = await wiremockRequests();
  const repo = specRepo();
  const cwd = gitRepo(repo);
  const journal = loopJournal(repo);
  const stateReads = () => requestLog(loopLog(log)).filter(({ url }) => url.includes('/actions/workflows/tests.yml/runs')).length;
  const term = startClaude(terminal, cwd, mod, startLoop(cwd, { ...wiremockEnv('pr-pane/fading', log, 'gho_mod', repo), ...env }), { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#41 Merges second/)).toBeVisible({ timeout: 15_000 });
  wiremockEnv('pr-pane/fading-merged', log);
  wiremockEnv('pr-pane/fading-merged', loopLog(log));
  await journal.write('changed: issues');
  await expectTerminal(term.getByText(/✅ +● #41 Merges second/)).toBeVisible({ timeout: 15_000 });
  wiremockEnv('pr-pane/fading', log);
  wiremockEnv('pr-pane/fading', loopLog(log));
  for (const _ of [1, 2]) {
    const seen = stateReads();
    await journal.write('changed: issues');
    await expect.poll(stateReads, { timeout: 15_000 }).toBeGreaterThan(seen);
  }
  // Two more clock ticks: the mod's refresh for the last change has ended and drawn.
  await modTicks(loopUnit(repo), 2);
  expect(term.getByText(/✅ +● #41 Merges second/).cells.length).toBeGreaterThan(0);
}, 40_000);

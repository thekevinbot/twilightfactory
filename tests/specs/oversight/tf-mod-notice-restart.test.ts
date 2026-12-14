/**
 * The loop forgets which notices it printed when it restarts on new code, so it prints the same kept-worktree notices
 * again after each merge to main. The mod shows each chat notice once, whatever the loop repeats (#2237).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopJournal, specRepo } from '../../utils/systemd.ts';
import { startLoop } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const KEPT = 'notice: issue-719 merged into main: kept .worktrees/issue-719: uncommitted changes';

/**
 * Two loop runs, split by the restart line, each print the same kept-worktree notice. A last notice marks the end of
 * the journal, so the spec counts once the mod has read it all.
 */
test('A loop restart does not post the same notice into the chat again', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  const cwd = gitRepo(repo);
  const journal = loopJournal(repo);
  const term = startClaude(terminal, cwd, mod, startLoop(cwd, wiremockEnv('pr-pane/recent', log, 'gho_mod', repo)), { cols: 160 });
  await journal.write('main: STOP');
  await journal.write(KEPT);
  await expectTerminal(term.getByText('kept .worktrees/issue-719')).toBeVisible({ timeout: 15_000 });
  for (const line of ['tf: exiting: its code changed', 'main: STOP', KEPT, 'notice: pulled main to abc1234']) {
    await journal.write(line);
  }
  await expectTerminal(term.getByText('tf: pulled main to abc1234')).toBeVisible({ timeout: 15_000 });
  const lines = term.getBuffer().map(row => row.join(''));
  expect(lines.filter(line => line.includes('kept .worktrees/issue-719')).length).toBe(1);
});

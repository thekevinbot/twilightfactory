/** No agent starts on an epic from the pane (#1028). */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const BAR = 'a start an agent';

/**
 * The pr-pane/epics fixture has open epic #120 with sub-issues. Agents work sub-issues, never the epic, so a there
 * makes no worktree (#1028).
 */
test("It leaves a off the bar on an epic's row, and a there starts no agent", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  const term = startClaude(terminal, cwd, mod, { ...wiremockEnv('pr-pane/epics', log, 'gho_epics') }, { cols: 160 });
  await expectTerminal(term.getByText(/#120 Nest the pane/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  // The bar is drawn for an epic's row; the toast below names which.
  await expectTerminal(term.getByText('e expand')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(BAR).cells).toEqual([]);
  term.write('a');
  // a on an epic claims it (#1134); its toast shows the key was handled.
  await expectTerminal(term.getByText(/tf: (?:claimed #120|couldn't claim #120|#120 not claimed)/)).toBeVisible({ timeout: 15_000 });
  expect(existsSync(path.join(cwd, '.worktrees/issue-120'))).toBe(false);
}, 60_000);

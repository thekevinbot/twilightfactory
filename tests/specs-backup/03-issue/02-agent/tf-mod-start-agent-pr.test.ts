/**
 * The pane offers no start agent on an issue that an open pull request closes (#938).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../../packages/twilight-factory/mod', import.meta.url));

/**
 * Pull request #92 closes #91, so tf's pull-request machine starts its agents: the pane offers none. `a` on the row gives
 * a fixed reason, and the issue view drops its start agent button.
 */
test('It offers no start agent on an issue an open pull request closes, in its view or by a on its row', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  const term = startClaude(terminal, cwd, mod, { ...wiremockEnv('claude-code/issue-view-open-pr', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  // #91 can't be started, so its bar offers close but no a; the toast names the row a went to.
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText('a start an agent').cells).toEqual([]);
  // Keys sent together reach the prompt as one chunk of text, so Enter waits until the a is taken.
  term.write('a');
  await expectTerminal(term.getByText('tf: no agent: a pull request closes #91')).toBeVisible();
  term.write('\r');
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText('Esc back')).toBeVisible();
  expect(term.getByText('start agent').cells).toEqual([]);
  expect(existsSync(path.join(cwd, '.worktrees/issue-91'))).toBe(false);
}, 60_000);
